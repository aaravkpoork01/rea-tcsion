// Site appearance. The administrator chooses the default; each browser can
// still override it locally. Quiz, login and result screens deliberately do
// not use this value, so the exam interface keeps its fixed styling.
export const THEME_MODES = Object.freeze(["system", "light", "dark"]);
export const THEME_DEFAULT = "light";

export function normaliseTheme(value) {
  const mode = String(value ?? "").trim().toLowerCase();
  return THEME_MODES.includes(mode) ? mode : THEME_DEFAULT;
}
