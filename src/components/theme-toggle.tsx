"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

import { MoonIcon, SunIcon } from "@/components/icons";

// The inline script in src/app/layout.tsx applies the same logic before
// paint; this component keeps <html data-theme> and the switch in sync after.
const STORAGE_KEY = "theme";
const darkQuery = "(prefers-color-scheme: dark)";

function savedTheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

function resolvedTheme() {
  return savedTheme() ?? (matchMedia(darkQuery).matches ? "dark" : "light");
}

function applyTheme(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
}

// Re-renders whenever data-theme changes, from this or any other instance.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

const isDark = () => document.documentElement.dataset.theme === "dark";

export function ThemeToggle() {
  // The server can't know the theme; the client value takes over on hydration.
  const dark = useSyncExternalStore(subscribe, isDark, () => false);

  // Dev Strict Mode resets <html> attributes on remount; put the theme back
  // before paint. A no-op in production.
  useLayoutEffect(() => applyTheme(resolvedTheme()), []);

  // Until the user picks a theme, follow the OS as it changes.
  useEffect(() => {
    const media = matchMedia(darkQuery);
    const onChange = () => {
      if (!savedTheme()) applyTheme(media.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  function toggle() {
    const next = dark ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={toggle}
      className="relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border border-line-strong bg-surface-sunken p-0.5 transition-colors aria-checked:border-brand aria-checked:bg-brand"
    >
      <span
        aria-hidden="true"
        className={`flex size-6 items-center justify-center rounded-full bg-surface text-ink shadow-card transition-transform duration-200 motion-reduce:transition-none ${dark ? "translate-x-6" : "translate-x-0"}`}
      >
        {dark ? <MoonIcon width={14} height={14} /> : <SunIcon width={14} height={14} />}
      </span>
    </button>
  );
}
