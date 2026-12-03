import { expect, test } from "bun:test";
import inventory from "../inventory.json";

const tokensCss = await Bun.file(new URL("../src/tokens.css", import.meta.url)).text();
const fontsCss = await Bun.file(new URL("../src/fonts.css", import.meta.url)).text();
const lightBlock = tokensCss.slice(0, tokensCss.indexOf('[data-theme="dark"] {'));
const darkBlock = tokensCss.slice(tokensCss.indexOf('[data-theme="dark"] {'), tokensCss.indexOf("@media"));
const renamed = new Set(["--col1", "--col", "--gutter"]);

test("every Spill token is listed with a keep or change note", () => {
  expect(inventory.tokens.length).toBeGreaterThan(80);
  for (const t of inventory.tokens) {
    expect(["keep", "change"]).toContain(t.decision);
    expect(t.note.length).toBeGreaterThan(5);
  }
});

test("every kept or changed color token exists in the light and dark themes", () => {
  for (const t of inventory.tokens) {
    if (renamed.has(t.name)) continue;
    expect(lightBlock).toContain(`${t.name}: ${t.light};`);
    expect(darkBlock).toContain(`${t.name}: ${t.dark};`);
  }
  for (const n of ["--card-w: 440px", "--edge: 32px"]) expect(lightBlock).toContain(n);
});

test("every Spill component is listed with a keep or change note", () => {
  const classes = inventory.components.flatMap((c) => c.classes);
  expect(new Set(classes).size).toBe(classes.length);
  expect(classes.length).toBeGreaterThan(300);
  for (const c of inventory.components) {
    expect(["keep", "change"]).toContain(c.decision);
    expect(c.note.length).toBeGreaterThan(5);
    expect(c.becomes.length).toBeGreaterThan(0);
    expect(c.classes.length).toBeGreaterThan(0);
  }
});

test("fonts match Spill: Geist and Geist Mono, self-hosted", async () => {
  expect(inventory.fonts.some((f) => f.startsWith("Geist,"))).toBe(true);
  expect(inventory.fonts.some((f) => f.startsWith('"Geist Mono"'))).toBe(true);
  expect(tokensCss).toContain("--font-sans: Geist,");
  expect(tokensCss).toContain('--font-mono: "Geist Mono",');
  const files = [...fontsCss.matchAll(/url\("\.\.\/fonts\/([^"]+)"\)/g)].map((m) => m[1]!);
  expect(fontsCss).toContain('font-family: "Geist";');
  expect(fontsCss).toContain('font-family: "Geist Mono";');
  expect(files.length).toBe(4);
  for (const f of files) expect(await Bun.file(new URL(`../fonts/${f}`, import.meta.url)).exists()).toBe(true);
});
