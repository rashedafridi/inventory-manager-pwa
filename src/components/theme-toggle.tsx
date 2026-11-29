"use client";

import { useEffect, useState } from "react";

type Theme = "light" | "dark";

const STORAGE_KEY = "inventory-manager-theme";

function applyTheme(theme: Theme) {
  const root = document.documentElement;

  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

export default function ThemeToggle({onlyIcon=false}) {
  const [theme, setTheme] = useState<Theme>("light");
  const [isReady, setIsReady] = useState(false);

  // Restore the saved theme when the component mounts.
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem(STORAGE_KEY);
      const initialTheme: Theme =
        savedTheme === "dark" ? "dark" : "light";

      setTheme(initialTheme);
      applyTheme(initialTheme);
    } catch {
      applyTheme("light");
    } finally {
      setIsReady(true);
    }
  }, []);

  function toggleTheme() {
    const nextTheme: Theme = theme === "light" ? "dark" : "light";

    setTheme(nextTheme);
    applyTheme(nextTheme);

    try {
      localStorage.setItem(STORAGE_KEY, nextTheme);
    } catch {
      // Theme still changes for the current session if storage is unavailable.
    }
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      disabled={!isReady}
      aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
      aria-pressed={theme === "dark"}
      className="
        inline-flex items-center gap-2
        rounded-control border border-border
        bg-card px-4 py-2
        text-sm font-medium text-card-foreground
        transition-colors
        hover:bg-muted
        focus-visible:outline-2
        focus-visible:outline-offset-2
        focus-visible:outline-ring
        disabled:cursor-not-allowed disabled:opacity-50
      "
    >
      <span aria-hidden="true">
        {theme === "light" ? "🌙" : "☀️"}
      </span>

      {!onlyIcon ? theme === "light" ? "Dark mode" : "Light mode" : ""}
    </button>
  );
}