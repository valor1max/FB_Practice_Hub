---
id: 13
slug: design-and-ux
title: Design system and UX rules
track: Web
minutes: 60
summary: Ten CSS custom properties that make the whole visual system, light and dark from one set of tokens, and the writing and accessibility rules every page follows.
---

# Design system and UX rules

**By the end of this lesson you can:** style a new page so it fits the
console in both themes without new colors, and review a screen against the
console's UX rules.

## Tokens: the whole system is ten variables

`web/app/globals.css` starts with the design tokens:

```css
:root {
  color-scheme: light dark;
  --paper:   light-dark(#F6F7F5, #12171C);   /* the room the console lives in */
  --surface: light-dark(#FFFFFF, #1A2129);   /* raised surfaces: tables, panels */
  --ink:     light-dark(#1C2733, #E3E8ED);   /* body text */
  --muted:   light-dark(#5B6B7A, #97A5B2);   /* secondary text */
  --line:    light-dark(#D8DDE0, #2D3741);   /* hairlines */
  --act:     light-dark(#24527A, #82B2DE);   /* interactive: links, focus, nav */
  --act-ink: light-dark(#FFFFFF, #0F1B27);   /* text on an --act background */
  --amber:   light-dark(#B97C10, #E2A845);   /* status: expiring / waiting */
  --red:     light-dark(#A8402F, #E8826F);   /* status: expired / SPOF / gap */
  --green:   light-dark(#2E6B4F, #66BF92);   /* status: clear */
}
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"]  { color-scheme: dark; }
```

Use the tokens, never raw colors. A new component written with
`var(--surface)` and `var(--line)` is correct in both themes for free.

### How light and dark work

- **`light-dark(a, b)`** picks `a` or `b` from the element's `color-scheme`.
- `color-scheme: light dark` follows the operating system's setting.
- The header toggle **pins** a theme: it writes a `theme` cookie and sets
  `data-theme` on `<html>`. `layout.tsx` reads the cookie on the server and
  writes `data-theme` into the first HTML, so a pinned theme never flashes.
- `color-scheme` also themes native controls (date pickers, selects,
  scrollbars), which hand-written CSS can't reach.
- Dark values aren't inverted light values: status colors are lifted so they
  keep contrast on a dark surface.

### Signal colors carry status, never decoration

Amber, red and green mean something operational every time. When a lead sees
red, it's an expired cert, a single point of failure or a coverage gap, never
a decorative accent. Interactive things use `--act` only.

## The UX rules the console follows

1. **Color is never the only signal.** `<Tag tone="red">expired</Tag>`: the
   word carries the meaning, color reinforces it. Required for color-blind
   users, grayscale printouts and screenshots.
2. **The page renders; the API decides.** The Today queue arrives ranked from
   the API. The page doesn't re-sort or re-judge.
3. **Empty states invite action.** "Nothing scheduled. A 20-minute talk on
   the last gotcha someone hit is a fine start." Not "No data".
4. **Errors give directions.** `LoadError` names the fix: start the API with
   this command, or pick a practice in the switcher. No apologies, no vague
   "something went wrong".
5. **Buttons say what happens.** "Log session", "Save attendance",
   "Record outcome". Never "Submit" or "OK".
6. **Forms stay out of the way.** Collapsed until wanted, so the page's
   focus stays on the data.
7. **Destructive actions ask twice.** `ActionButton`'s `confirm` prop.
8. **Honest navigation.** The nav only links to what works.

## Accessibility details in the code

| Technique | Where | Why |
|---|---|---|
| `aria-current="page"` | `Nav.tsx` | screen readers announce the current section |
| `aria-label` on icon-only buttons | filter chip × | a button needs a name |
| `role="menu"` / `menuitem`, arrow keys, Escape | `FilterTable` context menu | keyboard and screen-reader use |
| `:focus-visible` outlines in `--act` | forms, menu | keyboard users see where they are |
| `font-variant-numeric: tabular-nums` | counts, numbers | digits line up in columns |
| `.scroll-x` wrapper | wide tables | one wide table doesn't make the whole page scroll |
| real `<label>` for every input | `QuickForm` | clicking the label focuses the field |

## Layout conventions

- `PageHead`: an `<h1>` and one sentence saying what the screen is for.
- `<h2>` per section; `.note` for a rule or definition under a table.
- Tables: `th.num`/`td.num` right-align numbers; `table.compact` for small
  reference tables.
- One `@media (max-width: 720px)` block tightens the header for narrow
  screens.

## Try it

1. Open the console, toggle the theme, and inspect `<html>`: watch
   `data-theme` change.
2. In DevTools, change `--act` on `:root` and watch every link and button
   follow.
3. In DevTools' Rendering panel, emulate `prefers-color-scheme: dark` with no
   cookie set (clear the `theme` cookie) and see the OS setting take over.

## Key terms

- **Design token** — a named value (`--act`, `--line`) used instead of raw colors or sizes.
- **CSS custom property** — a CSS variable, `--name: value`, read with `var(--name)`.
- **light-dark()** — a CSS function returning its first or second argument based on `color-scheme`.
- **color-scheme** — tells the browser which themes an element supports; also themes native controls.
- **Signal color** — a color reserved for status meaning.
- **Empty state / error state** — what a screen shows with no data / when loading failed; both should tell the user what to do.

## Check your understanding

```quiz
{"q": "You add a new panel with background #fff. What breaks?", "options": ["Nothing", "It stays white in dark mode; use var(--surface) instead", "The cookie", "Hydration"], "answer": 1, "why": "Raw colors don't follow the theme. Tokens defined with light-dark() switch automatically."}
```

```quiz
{"q": "Why does layout.tsx write data-theme on the server instead of letting ThemeToggle set it after load?", "options": ["Servers are faster", "So a pinned theme is correct in the first paint, with no flash", "Cookies can't be read in the browser", "It's required by Next"], "answer": 1, "why": "The server reads the theme cookie and renders <html data-theme> directly, so the page never paints in the wrong theme first."}
```

```quiz
{"q": "A designer wants green buttons for 'Save'. What does the console's rule say?", "options": ["Fine", "No: green means 'status: clear'; interactive elements use --act", "Only in dark mode", "Use amber instead"], "answer": 1, "why": "Signal colors carry status meaning only, so red, amber and green on screen are always operational facts."}
```

```quiz
{"q": "Why does every Tag contain a word even though it's also colored?", "options": ["SEO", "Color must never be the only carrier of meaning (accessibility, print, screenshots)", "To fill space", "Tags require text"], "answer": 1, "why": "Color-blind users, grayscale printouts and screen readers all rely on the word."}
```

## Lab 13: Theme audit

**Goal:** find facts in the source, the way you would when reviewing a
design change. Run `node training/check.mjs 13` once to create
`training/work/lab-13.txt`, then fill in:

| Key | What to find |
|---|---|
| `interactive_token` | the custom property used for links, focus and nav (with `--`) |
| `status_red_token` | the custom property for expired / SPOF / gap |
| `theme_cookie` | the theme cookie's name |
| `theme_attribute` | the attribute on `<html>` that pins the theme |
| `css_function` | the CSS function that picks a light or dark value (name only) |
| `token_count` | how many custom properties are declared in the `:root` block that starts `globals.css` |

Then run `node training/check.mjs 13`.

**Hint:** `grep -n "^  --" web/app/globals.css | head -20`, `web/lib/theme.ts`,
and `web/app/layout.tsx`.
