/**
 * Light/dark theme state.
 *
 * The choice persists in localStorage ("casetracker-theme"); with nothing
 * stored the OS preference (prefers-color-scheme) decides. The `dark` class
 * is toggled on <html>, which Tailwind's class-based `dark:` variant keys
 * off (configured in index.css). An inline script in index.html applies the
 * stored theme before the first paint so there is no flash of the wrong
 * theme on load.
 */
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const STORAGE_KEY = "casetracker-theme";

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function initialTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return readStored() ?? systemTheme();
}

let current: Theme = initialTheme();
const subscribers = new Set<() => void>();

function apply(t: Theme): void {
  document.documentElement.classList.toggle("dark", t === "dark");
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(t: Theme): void {
  current = t;
  try {
    localStorage.setItem(STORAGE_KEY, t);
  } catch {
    // Storage unavailable (private mode etc.) — theme still applies for now.
  }
  apply(t);
  for (const fn of subscribers) fn();
}

export function toggleTheme(): void {
  setTheme(current === "dark" ? "light" : "dark");
}

export function subscribeTheme(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/** Reactive theme for components. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, getTheme, getTheme);
}

// Apply once at module load (index.html's inline script already did the
// pre-paint pass; this keeps the class authoritative for the React tree).
if (typeof document !== "undefined") apply(current);