// The theme cookie's name, shared by layout.tsx (server) and ThemeToggle.tsx
// (client). It lives in a plain module because a non-component export from a
// "use client" file arrives on the server as a client reference, not a string.
export const THEME_COOKIE = "theme";
