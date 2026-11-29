/** @type {import('tailwindcss').Config} */
const config = {
  darkMode: "class",

  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-geist-sans)", "Arial", "sans-serif"],
        mono: ["var(--font-geist-mono)", "monospace"],
      },

      boxShadow: {
        card: "0 1px 3px 0 rgb(0 0 0 / 0.08)",
        elevated: "0 8px 24px -8px rgb(0 0 0 / 0.12)",
        "dark-card": "0 1px 3px 0 rgb(0 0 0 / 0.35)",
      },

      borderRadius: {
        card: "0.75rem",
        control: "0.5rem",
      },

      transitionDuration: {
        DEFAULT: "200ms",
      },
    },
  },
};

export default config;