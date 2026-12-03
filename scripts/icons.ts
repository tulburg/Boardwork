// Builds every app icon from assets/icon.png, the one source file. Swap that file and run
// `bun run icons` to update the favicon and the desktop icons. Uses macOS sips and iconutil.
import { $ } from "bun";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const src = join(root, "assets/icon.png");

await $`sips -z 64 64 ${src} --out ${join(root, "web/public/favicon.png")}`.quiet();
await $`sips -z 512 512 ${src} --out ${join(root, "desktop/icons/icon.png")}`.quiet();

const set = join(mkdtempSync(join(tmpdir(), "bw-icons-")), "icon.iconset");
await $`mkdir -p ${set}`;
for (const n of [16, 32, 128, 256, 512]) {
  await $`sips -z ${n} ${n} ${src} --out ${join(set, `icon_${n}x${n}.png`)}`.quiet();
  await $`sips -z ${n * 2} ${n * 2} ${src} --out ${join(set, `icon_${n}x${n}@2x.png`)}`.quiet();
}
await $`iconutil -c icns ${set} -o ${join(root, "desktop/icons/icon.icns")}`;
console.log("Icons written: web/public/favicon.png, desktop/icons/icon.png, desktop/icons/icon.icns");
