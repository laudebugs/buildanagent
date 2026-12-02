/**
 * Writes each published package's guides into `packages/<pkg>/docs/guides/` from the docs pages
 * (src/package-guides/guides.ts). Run it after changing a page a package ships:
 *
 *   pnpm --filter @buildanagent/docs guides
 *
 * test/package-guides.test.ts fails while a committed guide differs from what this writes.
 */
import { GUIDE_PACKAGES, renderGuides, writeGuides } from "../src/package-guides/guides.js";

for (const pkg of GUIDE_PACKAGES) {
  writeGuides(pkg);
  const guides = renderGuides(pkg);
  const bytes = [...guides.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  console.log(`${pkg.name}: ${guides.size} guides, ${Math.round(bytes / 1024)} KiB`);
}
