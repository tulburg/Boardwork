# Design system

`packages/ui` (`@boardwork/ui`) is Boardwork's design system, ported from Spill (S-5). The web app
and the desktop app (which shows the web app) both import `@boardwork/ui/styles.css` and its React
components. The reference page at `/ui` on the web dev server shows every component in light and
dark.

## Sources

- Spill's stylesheet (`ui/app.css`): every color token and component.
- [Unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0): spacing, type,
  radius, depth and color rules.
- Emil Kowalski's motion guidance: ease-out curves, short durations, press feedback, animate only
  transform and opacity.

## Craft rules

The tokens and components were checked against these rules. A rule a Spill value broke is noted on
that token or component below.

1. Spacing sits on a 4px grid. 2px only for nudges inside small controls.
2. Space inside a group is smaller than space between groups.
3. Five type sizes (11, 12, 13, 15, 24), weights 400, 500 and 600. No 700.
4. Sentence case. No uppercase tracked labels; no letter spacing under 40px.
5. Numbers use tabular figures; ids and counts use Geist Mono.
6. Radius: 4 for tags and keycaps, 6 to 8 for controls, 12 for cards and menus, 16 for panels.
   Inner radius = outer radius minus padding, never below 4.
7. Neutral surfaces and hairline borders. One accent (indigo) for focus, selection and links only.
   State colors carry meaning only.
8. No hue gradients on surfaces. The completed seal's single sheen is the one exception.
9. Shadows are neutral, soft and small: `--shadow-sm`, `--shadow-md`, `--shadow-lg`.
10. One easing curve, `--ease: cubic-bezier(0.23, 1, 0.32, 1)` (ease-out). 120ms for hover and
    press, 160ms for menus, 240ms for sheets and entrances.
11. Transitions name their properties; never `all`. Animate transform and opacity, never width or
    height (the progress bar uses `scaleX`).
12. Buttons scale to 0.97 when pressed. Hover styles apply only on hover-capable pointers.
13. Looping motion only on live things: the running card's border, the live dot, the building bar.
    Everything stops under `prefers-reduced-motion`.
14. A visible focus ring for keyboard users.

## Fonts

Geist and Geist Mono, the same as Spill, self-hosted in `packages/ui/fonts` (SIL Open Font
License) so the desktop app works offline.

## Themes

Light values sit on `:root`, dark on `[data-theme="dark"]`. With no `data-theme` the OS setting
decides. `setTheme("light" | "dark" | "system")` switches it. Any element can carry `data-theme` to
theme just its subtree, which the reference page uses to show both at once.

## Composer

`Composer` is the one text box for every place a user writes: the board brief, session messages,
chat, question answers and comments (S-6). Every message surface uses it; pass the surface so it
gets the right label, placeholder and send button.

```tsx
<Composer surface="session" people={members} unfurl={unfurlLink} onSend={(m) => post(m)} />
```

- Markdown converts as you type, the same editor as Spill's brief: `**bold**`, `*italic*`,
  `__underline__`, `~~strike~~`, `` `code` ``, `[text](url)`, `# `, `- `, `1. `, `[ ] `, `> `,
  ```` ``` ```` and `---`. Undo, redo and Tab indenting work.
- Pasting HTML keeps its structure: code stays code, lists stay lists, links and headings carry
  over (`composer/paste.ts`).
- Pasting, dropping or picking files attaches them. A pasted link on its own attaches as a link
  with a title, description and image from `GET /api/unfurl` (public addresses only). Each
  attachment shows a thumbnail and can be removed before sending.
- `@` lists the people and agents passed in `people`; `:` and two letters list emoji. Arrows,
  Enter or Tab pick, Escape closes.
- Cmd+Enter or the button sends `{ markdown, mentions, attachments }`. Uploading the files is the
  surface's job.

## Components

Each Spill component, what it became, and whether it was kept or changed. The class lists are in
`packages/ui/inventory.json`. Components marked with a spec are ported with that feature.

| Spill component | Decision | Becomes | Note |
| --- | --- | --- | --- |
| Button | change | Button | Kept the 32px ink primary. Press now scales to 0.97 (Emil Kowalski) instead of an inset shadow; flex: 1 removed so buttons size to their label; hover only on hover-capable pointers. |
| Small key button | keep | IconButton | 24px square, 6px radius. |
| Keycap | keep | Kbd | Mono 12px keycap, 4px radius. |
| Top bar | change | Topbar (S-7) | Spill's floating pill bar becomes a full-width 52px header with 32px edges (D-11); ported with the dashboard. |
| Menu | keep | Menu, MenuItem, MenuSeparator | 14px panel radius with 8px rows inside 6px padding (nested radius). Opens with a 3px rise over 160ms. |
| Search | change | SearchField, SearchGroup, SearchRow | Results group by section (D-13). 7px row padding moves to 8px (4px grid). |
| Card | change | Card | 12px radius, 1px hairline. Width 440 (D-10); padding 12 moves to 16 so the larger card breathes; gap 10 moves to 12 (4px grid). |
| Card states | change | Card state prop | Spill's state borders carried over (D-12): pending dashed, queued hairline, active sweep in the agent's color, blocked amber ring, completed muted. Looping sweep kept because the card is live; stops under reduced motion. |
| Seal | keep | Seal | Completed seal with its one sheen; the only place hue gradients appear. |
| Pills | change | Pill | Kept 20px pills. Draft pills move from indigo fill to neutral (one accent). States renamed to session states. |
| Status dot and live dot | change | Dot, LiveDot | The pulse stays only on live things. |
| Section tag | keep | SectionTag | 11px tag with a 6px color square from --sec-N (D-13). |
| Link chip | change | Chip | Linked-session chips (D-11). Hover is a neutral surface step instead of an indigo fill. |
| Version tag | change | VersionTag | The uppercase tracked NEW label becomes sentence case 11px (Unslop). |
| Progress | change | Progress | Bar animates transform: scaleX instead of width (Unslop, Emil Kowalski: never animate width). Sheen kept only while building. |
| Spinner | keep | Spinner | Linear spin is right for a spinner. |
| Option | change | Option | Question options. 6px 10px padding moves to 8px 12px (4px grid). |
| Checks | keep | Checks | Acceptance checks with pass and fail dots. |
| Text input | keep | Input | 32px, 8px radius, focus ring in the state color. |
| Sheet | change | Sheet | 16px panel, 24px padding. Title weight 700 moves to 600 and loses its negative tracking under 40px (Unslop). Enters with a 12px slide over 200ms. |
| Tabs | keep | Tabs | Underline tabs, 13px. |
| Empty state | keep | Empty | Muted centered text. |
| Theme picker | keep | ThemePicker | Light, dark and system previews. |
| Markdown and diff | keep | Spec body (S-13) | Ported with spec.md versions and diff. |
| Timeline events | keep | Timeline (S-16) | Ported with the session timeline. |
| Threads | keep | Chat (S-27) | Ported with session chat. |
| Spotlight strip and board layout | change | Board (S-15) | Spill's tree board becomes the S-15 board of state rows (D-10 to D-13). |
| Brief dialog | keep | Board from a brief (S-8) | Ported with the brief flow; uses Sheet's tokens. |
| Composer | keep | Composer (S-6) | Ported with the rich composer. |
| Design viewer | keep | Design canvas (S-26) | Ported with the design canvas and review. |

## Tokens

Every Spill token, kept or changed. Values for both themes are in `packages/ui/inventory.json` and
`packages/ui/src/tokens.css`. New scales (spacing, type, radius, shadow, motion, layout, agent
colors) are defined at the top of `tokens.css`.

| Tokens | Decision | Note |
| --- | --- | --- |
| `--canvas`, `--card`, `--border`, `--line`, `--text`, `--text-2`, `--muted`, `--faint`, `--inset` | keep | Neutral ramp. Within a step of Unslop's graphite ramp; muted text passes 4.5:1 on card. |
| `--dot` | change | Board backgrounds are plain gray with no dots (D-12). Kept only for the design canvas. |
| `--done-bg`, `--done-border` | keep | Completed cards. |
| `--badge-ring`, `--on-ink`, `--on-color`, `--glass`, `--sheen`, `--sheen-hi`, `--seal-edge`, `--ink-rgb`, `--shadow-rgb` | keep | Surface helpers for rings, glass, sheens and shadows. |
| `--ring-2`, `--ring-3`, `--glint` | change | The running border now takes the building agent's color (D-12), set with --agent on the card. Kept as the default ink sweep. |
| `--amber`, `--amber-strong`, `--amber-text`, `--amber-bg`, `--amber-hover`, `--amber-fill`, `--amber-soft`, `--amber-line`, `--amber-box`, `--amber-rgb` | keep | Blocked and needs-you state. |
| `--green`, `--green-strong`, `--green-text`, `--green-ink`, `--green-fill`, `--green-fill-2`, `--green-bg`, `--green-bg-2`, `--green-wash`, `--green-rgb`, `--green-2-rgb` | keep | Completed and approved state, and the positive semantic color. |
| `--teal`, `--teal-text`, `--teal-line`, `--teal-border`, `--teal-soft`, `--teal-muted`, `--teal-bg`, `--teal-rgb` | keep | Recorded decisions. |
| `--indigo`, `--indigo-line`, `--indigo-text`, `--indigo-bg`, `--indigo-bg-2`, `--indigo-rgb` | change | One accent, used for focus rings, selection and links only. Unslop flags blue-violet fills, so it no longer fills pills. |
| `--violet-line`, `--violet-text` | keep | Design-kind tags. |
| `--holo-a`, `--holo-b`, `--holo-a-hi`, `--holo-b-hi` | change | Only on the completed seal's sheen, not on card surfaces (Unslop: no hue gradients on surfaces). |
| `--red`, `--red-text`, `--red-ink`, `--red-bg`, `--red-fill`, `--red-line`, `--red-line-2`, `--red-line-3`, `--red-rgb` | keep | Errors, rejection and the negative semantic color. |
| `--sec-1`, `--sec-2`, `--sec-3`, `--sec-4`, `--sec-5`, `--sec-6` | keep | Section tag colors (D-13). |
| `--col1`, `--col` | change | Spill's tree columns become --card-w: 440px, Boardwork's session card width (D-10). |
| `--gutter` | change | Becomes --edge: 32px, the consistent board edge (D-11). |

## Updating the inventory

```
bun scripts/spill-inventory.ts ~/Developer/Spill/ui/app.css
```

The script fails if a Spill token or class has no note in `packages/ui/inventory-map.ts`.
