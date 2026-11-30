// The build step that writes one starter zip per verification harness into dist/starters/, for the exercise tray's
// "Download zip" route (src/exercises/routes.ts names each zip). It runs after `astro build`, next to the playground
// step. A starter holds the files CI runs, copied from git's index so nothing untracked or generated slips in, at the
// same paths as in the repository, so the paths an exercise names hold in the starter too:
//
// - verify/<sdk>/ without results/, with its own package.json, which the transcript writer reads for the pins;
// - scripts/live/ and scripts/transcripts/, which every harness's runner imports;
// - apps/manual/src/data/harnesses.json, the table the transcript writer reads, and tsconfig.base.json, which the
//   harness's tsconfig extends;
// - a package.json at the top made from the harness's, with the same pins plus tsx at the root's pin, the root's pnpm
//   settings, and an `example` script; and a README.
//
// The zips are reproducible: zip.mjs fixes every timestamp and sorts the entries. scripts/exercise-routes-check.mjs
// unzips each built starter and runs its route.
//
// Usage: tsx scripts/starters-build.ts <dist directory>
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { REPOSITORY_URL, starterFile } from "../src/exercises/routes.js";
import { zip } from "./lib/zip.mjs";

/** The repository root, three levels above this script. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Root folders every harness's runner imports, and single files the runner or tsx reads. */
const SHARED_DIRS = ["scripts/live", "scripts/transcripts"];
const SHARED_FILES = [
  "apps/manual/src/data/harnesses.json",
  "tsconfig.base.json",
  "LICENSE",
  "LICENSE-APACHE",
  "LICENSE-MIT",
];

/** The harness directories, such as `verify/pi`, sorted. */
export function harnessDirs(root = REPO_ROOT): string[] {
  return readdirSync(join(root, "verify"))
    .filter((name) => statSync(join(root, "verify", name)).isDirectory())
    .sort()
    .map((name) => `verify/${name}`);
}

/** The tracked files under `paths`, from git's index, so untracked and generated files stay out. */
function trackedFiles(root: string, paths: string[]): string[] {
  const out = execFileSync("git", ["ls-files", "-z", "--", ...paths], { cwd: root, encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

type Manifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

/** The starter's own package.json: the harness's pins, tsx at the root's pin, the root's pnpm settings and scripts. */
export function starterManifest(root: string, harnessDir: string): string {
  const harness = JSON.parse(readFileSync(join(root, harnessDir, "package.json"), "utf8")) as Manifest;
  const rootManifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest & {
    packageManager: string;
  };
  const workspace = parse(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")) as Record<string, unknown>;
  const dependencies: Record<string, string> = { ...harness.dependencies };
  const tsx = rootManifest.devDependencies?.tsx;
  if (tsx === undefined) throw new Error("starters: the root package.json pins no tsx");
  dependencies.tsx = tsx;
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec)) {
      throw new Error(`starters: ${harnessDir} pins ${name} as "${spec}", which a standalone install cannot resolve`);
    }
  }
  const run = `cd ${harnessDir} && node scripts/run-examples.mjs examples`;
  const pnpm = Object.fromEntries(
    ["onlyBuiltDependencies", "ignoredBuiltDependencies", "overrides"].flatMap((key) =>
      workspace[key] === undefined ? [] : [[key, workspace[key]]],
    ),
  );
  const manifest = {
    name: starterFile(harnessDir).name,
    private: true,
    license: "Apache-2.0 OR MIT",
    type: "module",
    description: `The ${harnessDir} examples of the buildanagent manual, runnable offline against a mock model.`,
    packageManager: rootManifest.packageManager,
    // The runner imports TypeScript files from scripts/live/ without tsx, which needs Node's type stripping.
    engines: { node: ">=22.18.0" },
    scripts: { example: `${run} --only`, test: run },
    dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
    pnpm,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** The starter's README: what it holds and the two commands that run an example. */
export function starterReadme(harnessDir: string, exampleId: string): string {
  const { name } = starterFile(harnessDir);
  return `# ${name}: run the manual's examples offline

This folder runs the examples of \`${harnessDir}\` on your machine. They come from the buildanagent manual:
https://manual.buildanagent.fyi. Each example runs offline against a mock model, as the buildanagent repository's CI runs it, so it
needs no API key.

The starter has no lockfile. It pins the harness's own packages exactly, but those packages' dependencies resolve on the
day you install, so a newer release may behave differently from the one the manual's checks ran against.

You need Node 22.18 or later and pnpm. Install, then run an example by file name (no \`.ts\`):

\`\`\`sh
pnpm install
pnpm run example ${exampleId}
\`\`\`

The examples are in \`${harnessDir}/examples/\`, at the same paths the manual names. Edit one and run it again to see
what changed. \`pnpm test\` runs them all.

The files come from ${REPOSITORY_URL.replace(/\.git$/, "")} under Apache-2.0 OR MIT; see LICENSE.
`;
}

/** Every file of one harness's starter, keyed by its path inside the zip. */
export function starterFiles(root: string, harnessDir: string): Map<string, Buffer> {
  const { name } = starterFile(harnessDir);
  const files = new Map<string, Buffer>();
  const harnessFiles = trackedFiles(root, [harnessDir]).filter((path) => !path.startsWith(`${harnessDir}/results/`));
  for (const path of [...harnessFiles, ...trackedFiles(root, SHARED_DIRS), ...SHARED_FILES]) {
    files.set(`${name}/${path}`, readFileSync(join(root, path)));
  }
  files.set(`${name}/package.json`, Buffer.from(starterManifest(root, harnessDir)));
  // The repository's .npmrc rules. The starter ships no lockfile, so only the harness's own packages are pinned: a
  // release-age rule (pnpm's minimum-release-age) would stand in for one, but it fails for a harness whose transitive
  // dependency has only recent releases, such as Pi's schema package.
  files.set(`${name}/.npmrc`, readFileSync(join(root, ".npmrc")));
  const examples = `${harnessDir}/examples/`;
  const first = harnessFiles.find(
    (path) => path.startsWith(examples) && /^[^/]+\.ts$/.test(path.slice(examples.length)),
  );
  if (first === undefined) throw new Error(`starters: ${harnessDir} has no example`);
  const firstId = first.slice(examples.length, -".ts".length);
  files.set(`${name}/README.md`, Buffer.from(starterReadme(harnessDir, firstId)));
  return files;
}

/** Writes every harness's starter zip into `<dist>/starters/` and returns each zip's file name and size. */
export function buildStarters(dist: string, root = REPO_ROOT): { file: string; bytes: number }[] {
  const out = join(dist, "starters");
  mkdirSync(out, { recursive: true });
  return harnessDirs(root).map((harnessDir) => {
    const { file } = starterFile(harnessDir);
    const bytes: Buffer = zip(starterFiles(root, harnessDir));
    writeFileSync(join(out, file), bytes);
    return { file, bytes: bytes.length };
  });
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = process.argv[2];
  if (dist === undefined) throw new Error("usage: tsx scripts/starters-build.ts <dist directory>");
  const built = buildStarters(resolve(dist));
  const total = built.reduce((sum, { bytes }) => sum + bytes, 0);
  console.log(`starters: ${built.length} zips, ${(total / 1024).toFixed(0)} KiB in all`);
  for (const { file, bytes } of built) console.log(`  starters/${file} ${(bytes / 1024).toFixed(0)} KiB`);
}
