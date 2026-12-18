"use client";

import { useState, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { haptic } from "@/lib/haptics";

export type ThemeChoice = "light" | "dark";

export function applyTheme(choice: ThemeChoice) {
  document.documentElement.classList.add("theme-anim");
  document.documentElement.setAttribute("data-theme", choice);
  try {
    localStorage.setItem("tabsy-theme", choice);
  } catch {
    // private mode: theme still applies for this session
  }
}

function currentTheme(): ThemeChoice {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", onChange);
  };
}

/**
 * Quick light/dark toggle for headers. In the app it also writes through
 * to the profile theme via onChange; on landing/login it persists to
 * localStorage, which the layout pre-paint script and the store honour.
 */
export function ThemeToggle({
  onChange,
  className = "",
}: {
  onChange?: (choice: ThemeChoice) => void;
  className?: string;
}) {
  const theme = useSyncExternalStore<ThemeChoice | null>(
    subscribe,
    currentTheme,
    () => null,
  );
  const [, setTick] = useState(0);

  const next: ThemeChoice = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      aria-pressed={theme === "dark"}
      onClick={() => {
        haptic("toggle");
        applyTheme(next);
        setTick((n) => n + 1);
        onChange?.(next);
      }}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:border-linestrong active:translate-y-px ${className}`}
    >
      {theme === "dark" ? (
        <Sun size={20} strokeWidth={1.75} />
      ) : (
        <Moon size={20} strokeWidth={1.75} />
      )}
    </button>
  );
}
