/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // The app's own typeface and accent, also where a screen asks for Tailwind's default font or its indigo.
      fontFamily: { sans: ['"Noto Sans Thai"', '"Segoe UI"', 'sans-serif'] },
      colors: {
        indigo: { 200: '#b9ecc8', 300: '#8fe0a8', 400: '#66d687', 500: '#4cc46f', 600: '#23804a', 700: '#1c693c' },
        studio: {
          bg: '#0a0d14',
          sidebar: '#0e131f',
          surface: '#141a29',
          border: '#1f293d',
          accent: '#00d2ff',
          success: '#10b981',
          warning: '#f59e0b',
          text: '#e2e8f0',
          muted: '#818cf8',
        }
      }
    },
  },
  plugins: [],
}
