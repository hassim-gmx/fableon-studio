"use client";

import { SunMoon } from "lucide-react";
import { toggleTheme } from "../lib/theme";

export function ThemeButton() {
  return (
    <button
      type="button"
      className="iconbtn"
      aria-label="Switch light or dark theme"
      onClick={toggleTheme}
    >
      <SunMoon size={18} aria-hidden />
    </button>
  );
}
