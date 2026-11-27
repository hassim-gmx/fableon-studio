"use client";

/** Light or dark override stored per viewer; without one the OS preference applies. */
export function toggleTheme(): void {
  const root = document.documentElement;
  const current =
    root.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = current === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem("sf-theme", next);
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for this visit.
  }
}

/** Inline script for <head>: applies the saved theme before first paint, so there is no flash. */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("sf-theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;
