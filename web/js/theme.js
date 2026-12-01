// Light / dark theme. "auto" follows the system (prefers-color-scheme); "light" and "dark" force it through the
// data-theme attribute on <html>, which the dark CSS blocks of styles.css honour. The choice is a per-device
// convenience kept in localStorage; index.html applies it before the first paint to avoid a flash.
const KEY = "motilityj-theme";
export const THEMES = ["auto", "light", "dark"];

export function getTheme() {
  try { const v = localStorage.getItem(KEY); return THEMES.includes(v) ? v : "auto"; } catch { return "auto"; }
}

export function applyTheme(theme = getTheme()) {
  const root = document.documentElement;
  if (theme === "auto") delete root.dataset.theme; else root.dataset.theme = theme;
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#182028" : "#0f766e");
  listeners.forEach((fn) => fn(theme));
}

export function setTheme(theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: applies for this visit only */ }
  applyTheme(theme);
}

const listeners = new Set();
export const onThemeChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (getTheme() === "auto") applyTheme("auto"); });
