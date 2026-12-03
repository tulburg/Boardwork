// Keep or change notes for every Spill token and component (S-5). scripts/spill-inventory.ts
// joins these with Spill's stylesheet into inventory.json; a token or class with no note fails it.
export type Decision = "keep" | "change";
export type TokenNote = { decision: Decision; note: string };
export type ComponentGroup = {
  name: string;
  decision: Decision;
  // The @boardwork/ui component it became, or the spec that ports it with its feature.
  becomes: string;
  note: string;
  classes: (string | RegExp)[];
};

const tokenRules: [RegExp, TokenNote][] = [
  [/^--dot$/, { decision: "change", note: "Board backgrounds are plain gray with no dots (D-12). Kept only for the design canvas." }],
  [/^--(canvas|card|border|line|text|text-2|muted|faint|inset)$/, { decision: "keep", note: "Neutral ramp. Within a step of Unslop's graphite ramp; muted text passes 4.5:1 on card." }],
  [/^--(done-bg|done-border)$/, { decision: "keep", note: "Completed cards." }],
  [/^--(ring-2|ring-3|glint)$/, { decision: "change", note: "The running border now takes the building agent's color (D-12), set with --agent on the card. Kept as the default ink sweep." }],
  [/^--(badge-ring|on-ink|on-color|glass|sheen|sheen-hi|seal-edge|ink-rgb|shadow-rgb)$/, { decision: "keep", note: "Surface helpers for rings, glass, sheens and shadows." }],
  [/^--amber/, { decision: "keep", note: "Blocked and needs-you state." }],
  [/^--green/, { decision: "keep", note: "Completed and approved state, and the positive semantic color." }],
  [/^--teal/, { decision: "keep", note: "Recorded decisions." }],
  [/^--indigo/, { decision: "change", note: "One accent, used for focus rings, selection and links only. Unslop flags blue-violet fills, so it no longer fills pills." }],
  [/^--violet/, { decision: "keep", note: "Design-kind tags." }],
  [/^--holo/, { decision: "change", note: "Only on the completed seal's sheen, not on card surfaces (Unslop: no hue gradients on surfaces)." }],
  [/^--red/, { decision: "keep", note: "Errors, rejection and the negative semantic color." }],
  [/^--sec-/, { decision: "keep", note: "Section tag colors (D-13)." }],
  [/^--(col1|col)$/, { decision: "change", note: "Spill's tree columns become --card-w: 440px, Boardwork's session card width (D-10)." }],
  [/^--gutter$/, { decision: "change", note: "Becomes --edge: 32px, the consistent board edge (D-11)." }],
];

export function tokenNote(name: string): TokenNote | undefined {
  return tokenRules.find(([re]) => re.test(name))?.[1];
}

export const componentGroups: ComponentGroup[] = [
  { name: "Button", decision: "change", becomes: "Button", note: "Kept the 32px ink primary. Press now scales to 0.97 (Emil Kowalski) instead of an inset shadow; flex: 1 removed so buttons size to their label; hover only on hover-capable pointers.", classes: ["btn", "danger", "primary", "ghost", "sm"] },
  { name: "Small key button", decision: "keep", becomes: "IconButton", note: "24px square, 6px radius.", classes: ["kb"] },
  { name: "Keycap", decision: "keep", becomes: "Kbd", note: "Mono 12px keycap, 4px radius.", classes: ["kbd"] },
  { name: "Top bar", decision: "change", becomes: "Topbar (S-7)", note: "Spill's floating pill bar becomes a full-width 52px header with 32px edges (D-11); ported with the dashboard.", classes: ["chrome", "topbar", "tb-sep", "logo", "project", "pm-btn"] },
  { name: "Menu", decision: "keep", becomes: "Menu, MenuItem, MenuSeparator", note: "14px panel radius with 8px rows inside 6px padding (nested radius). Opens with a 3px rise over 160ms.", classes: ["project-menu", /^pm-/] },
  { name: "Search", decision: "change", becomes: "SearchField, SearchGroup, SearchRow", note: "Results group by section (D-13). 7px row padding moves to 8px (4px grid).", classes: ["s-field", "offline", "ph", "search-drop", /^s-(input|head|filter|filters|results|group|row|foot|empty)$/] },
  { name: "Card", decision: "change", becomes: "Card", note: "12px radius, 1px hairline. Width 440 (D-10); padding 12 moves to 16 so the larger card breathes; gap 10 moves to 12 (4px grid).", classes: ["opendesign", "s", "card", "head", "title", "why", "facts", "foot", "status", "depth0", "children", "node", "roots", "links", "linkrow", "latest", "follows", "is-new", "changed", "counts", "ccount", "entering", "selected", "ring", "flash", "spec", "actions", "row", "k", "sp", "id", "hd", "sub", "link", "group", "item", "n", "r", "t", "l", "d", "rl", "meta", "pos", "on", "off", "dim", "sel", "soon", "stay", "fresh", "now", "next", /^spot-(now|next)$/] },
  { name: "Card states", decision: "change", becomes: "Card state prop", note: "Spill's state borders carried over (D-12): pending dashed, queued hairline, active sweep in the agent's color, blocked amber ring, completed muted. Looping sweep kept because the card is live; stops under reduced motion.", classes: ["w", /^s-(approved|active|done|rejected|draft|discussing|replaced|open)$/, "held", "quiet", "upd", "building", "replaced", "certify", "q-open", "q-answered", "q-dropped", "decision", "dtext", "proposal", "redirect", "answer", "waits", "gate", "qid", "why"] },
  { name: "Seal", decision: "keep", becomes: "Seal", note: "Completed seal with its one sheen; the only place hue gradients appear.", classes: ["seal"] },
  { name: "Pills", decision: "change", becomes: "Pill", note: "Kept 20px pills. Draft pills move from indigo fill to neutral (one accent). States renamed to session states.", classes: ["pill", "spill-pill", /^st-(approved|active|discussing|open|rejected|draft|recorded|upd|changed|replaced)$/, "ready", "kindpill", "design", "replace"] },
  { name: "Status dot and live dot", decision: "change", becomes: "Dot, LiveDot", note: "The pulse stays only on live things.", classes: ["dot", "live", "dots"] },
  { name: "Section tag", decision: "keep", becomes: "SectionTag", note: "11px tag with a 6px color square from --sec-N (D-13).", classes: ["secchip"] },
  { name: "Link chip", decision: "change", becomes: "Chip", note: "Linked-session chips (D-11). Hover is a neutral surface step instead of an indigo fill.", classes: ["bchip", "bchips", "amber"] },
  { name: "Version tag", decision: "change", becomes: "VersionTag", note: "The uppercase tracked NEW label becomes sentence case 11px (Unslop).", classes: ["ver"] },
  { name: "Progress", decision: "change", becomes: "Progress", note: "Bar animates transform: scaleX instead of width (Unslop, Emil Kowalski: never animate width). Sheen kept only while building.", classes: ["ck", "sn", "tx", "done-check", "prog", "bar", "bar-wrap", "halves", "half", "todo", "reqs", "none", "split", "compact", "step", "activity"] },
  { name: "Spinner", decision: "keep", becomes: "Spinner", note: "Linear spin is right for a spinner.", classes: ["spin"] },
  { name: "Option", decision: "change", becomes: "Option", note: "Question options. 6px 10px padding moves to 8px 12px (4px grid).", classes: ["opt", "options", "chosen", "check", "box"] },
  { name: "Checks", decision: "keep", becomes: "Checks", note: "Acceptance checks with pass and fail dots.", classes: ["at", "count", "failed", "checkbox", "checks", "pass", "fail", "fix"] },
  { name: "Text input", decision: "keep", becomes: "Input", note: "32px, 8px radius, focus ring in the state color.", classes: ["reason", "err"] },
  { name: "Sheet", decision: "change", becomes: "Sheet", note: "16px panel, 24px padding. Title weight 700 moves to 600 and loses its negative tracking under 40px (Unslop). Enters with a 12px slide over 200ms.", classes: ["sheet", "sheet-head", "sheet-body", "sheet-foot", "prov"] },
  { name: "Tabs", decision: "keep", becomes: "Tabs", note: "Underline tabs, 13px.", classes: ["tabs", "tab", "empty-tab"] },
  { name: "Empty state", decision: "keep", becomes: "Empty", note: "Muted centered text.", classes: ["empty", "reading"] },
  { name: "Theme picker", decision: "keep", becomes: "ThemePicker", note: "Light, dark and system previews.", classes: ["nm", "v", "settings", /^st-(theme|themes|row|tab|tabs|head|esc|dot|group|scrim|body|bar|faint|project)$/, "pv", "pv-l", "pv-d", "pv-split"] },
  { name: "Markdown and diff", decision: "keep", becomes: "Spec body (S-13)", note: "Ported with spec.md versions and diff.", classes: ["frow", "c", "p", "dh", "dl", "op", "wa", "wd", "md", "diff", "codefiles", "file", "mono"] },
  { name: "Timeline events", decision: "keep", becomes: "Timeline (S-16)", note: "Ported with the session timeline.", classes: ["age", "lbl", "arr", "body", "move", "st", "who", "line", "tot", "ev", "blocks", "band", "is-new"] },
  { name: "Threads", decision: "keep", becomes: "Chat (S-27)", note: "Ported with session chat.", classes: [/^th-/] },
  { name: "Spotlight strip and board layout", decision: "change", becomes: "Board (S-15)", note: "Spill's tree board becomes the S-15 board of state rows (D-10 to D-13).", classes: ["a", "chips", "fold", "note", "timer", "top", "built", "compare", "plus", "minus", "tilde", "chev", "name", "needs", "sq", "focus-src", "strip", "spot-tag", "shift-pin", "grouptitle", "coltitle", "section", "sechead", "overview", "shift"] },
  { name: "Brief dialog", decision: "keep", becomes: "Board from a brief (S-8)", note: "Ported with the brief flow; uses Sheet's tokens.", classes: ["bf", "bl", "code", "doc", "play", /^brief-/] },
  { name: "Composer", decision: "keep", becomes: "Composer (S-6)", note: "Ported with the rich composer.", classes: ["attach", "badge", "chip", "thumb", "x", "hint", "send", "enter", "show", /^fab/, "msg-drop"] },
  { name: "Design viewer", decision: "keep", becomes: "Design canvas (S-26)", note: "Ported with the design canvas and review.", classes: ["comment-tool", "dragging", "lnk", "ns", "dbody", /^dz/, "design-win", "designs", "in-app"] },
];
