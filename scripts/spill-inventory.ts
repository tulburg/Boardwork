// Builds packages/ui/inventory.json from Spill's stylesheet (S-5): every design token with its
// light and dark value, and every class family assigned to a component group in
// packages/ui/inventory-map.ts. Fails if a token or class family has no note.
// Usage: bun scripts/spill-inventory.ts [path to Spill's ui/app.css]
import { componentGroups, tokenNote } from "../packages/ui/inventory-map";

const path = process.argv[2] ?? `${process.env.HOME}/Developer/Spill/ui/app.css`;
const css = await Bun.file(path).text();

function block(selector: string): string {
  const at = css.indexOf(selector + " {");
  if (at < 0) throw new Error(`no ${selector} block in ${path}`);
  return css.slice(at, css.indexOf("}", at));
}
function vars(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
  return out;
}
const light = vars(block(":root"));
const dark = vars(block(':root[data-theme="dark"]'));

const missing: string[] = [];
const tokens = [...light.keys()].map((name) => {
  const note = tokenNote(name);
  if (!note) missing.push(`token ${name}`);
  return { name, light: light.get(name)!, dark: dark.get(name) ?? light.get(name)!, ...note };
});

const families = [...new Set([...css.matchAll(/(?:^|[\s,>+~(])\.([a-z][a-z0-9-]*)/gm)].map((m) => m[1]!))].sort();
const groupOf = new Map<string, string>();
for (const f of families) {
  const g = componentGroups.find((g) => g.classes.some((c) => (c instanceof RegExp ? c.test(f) : c === f)));
  if (g) groupOf.set(f, g.name);
  else missing.push(`class .${f}`);
}
if (missing.length) {
  console.error(`No inventory note for:\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
const components = componentGroups.map(({ classes: _, ...g }) => ({
  ...g,
  classes: families.filter((f) => groupOf.get(f) === g.name),
}));
const unused = components.filter((c) => c.classes.length === 0).map((c) => c.name);
if (unused.length) {
  console.error(`Groups with no Spill classes: ${unused.join(", ")}`);
  process.exit(1);
}
const fonts = [...new Set([...css.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1]!.trim()))];
const out = { source: "Spill ui/app.css", fonts, tokens, components };
await Bun.write(new URL("../packages/ui/inventory.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`${tokens.length} tokens, ${families.length} class families in ${components.length} components`);
