// The one generator of the commands that run a book exercise on the reader's machine. The exercise tray prints them,
// scripts/starters-build.ts names its zips with them, and scripts/exercise-routes-check.mjs runs them end to end, so a
// command the book prints is one that check has run. It is pure string building with no Node import, because the
// browser imports it as well as the build.
//
// A route that failed its real run is left out by data: routes-omitted.json maps a harness directory to the routes it
// leaves out, each with the reason, and the check skips them.
import omittedJson from "./routes-omitted.json" with { type: "json" };

/** The public repository each route clones. */
export const REPOSITORY_URL = "https://github.com/laudebugs/buildanagent.git";

/** Where an example lives: a verification harness under `verify/`, or one of our packages under `packages/`. */
export type ExerciseKind = "verify" | "package";

/** An example file an exercise names, resolved to what the routes need. */
export interface ExerciseTarget {
  /** The file's path from the repository root, such as `verify/pi/examples/06-compaction.ts`. */
  readonly path: string;
  /** The directory of its harness or package, such as `verify/pi`. */
  readonly dir: string;
  /** The example's id: its file name without `.ts`, such as `06-compaction`. */
  readonly id: string;
  /** Whether the file belongs to a verification harness or to one of our packages. */
  readonly kind: ExerciseKind;
}

/** The three ways to run an exercise: in a full clone, in a sparse clone, or from a downloaded starter. */
export type RouteId = "clone" | "sparse" | "zip";

/** One step of a route: a sentence, and the command to type or the file to download when there is one. */
export interface RouteStep {
  /** What the step does, in a sentence. */
  readonly text: string;
  /** A shell command to run from where the previous step left the reader. */
  readonly command?: string;
  /** A link to download, relative to the site's root. */
  readonly href?: string;
}

/** One route, with the label its switch shows and its steps in order. */
export interface Route {
  readonly id: RouteId;
  readonly label: string;
  readonly steps: readonly RouteStep[];
}

/** Routes left out for a harness or package directory, each with the reason its real run failed. */
export type OmittedRoutes = Readonly<Record<string, Readonly<Partial<Record<RouteId, string>>>>>;

/** What decides which routes a target gets. */
export interface RouteAvailability {
  /** The routes whose real run failed, which are left out rather than shown broken. */
  readonly omitted: OmittedRoutes;
}

/** The labels of the route switch, in the order the tray shows them. */
export const ROUTE_LABELS: Readonly<Record<RouteId, string>> = {
  clone: "I have a clone",
  sparse: "Clone only this",
  zip: "Download zip",
};

/** The committed record of routes that failed their real run (`routes-omitted.json`). */
export const OMITTED_ROUTES: OmittedRoutes = omittedJson as OmittedRoutes;

/** The availability the book uses: the committed record of failed routes. */
export const DEFAULT_AVAILABILITY: RouteAvailability = { omitted: OMITTED_ROUTES };

// A harness runs every .ts file directly in its examples/ folder; a package's book examples are the numbered ones.
const VERIFY_EXAMPLE = /^verify\/([a-z0-9][a-z0-9-]*)\/examples\/([A-Za-z0-9][A-Za-z0-9._-]*)\.ts$/;
const PACKAGE_EXAMPLE = /^packages\/([a-z0-9][a-z0-9-]*)\/examples\/(\d{2}-[a-z0-9-]+)\.ts$/;

/**
 * Resolves an example path from an exercise to its harness or package, or returns `undefined` for any other path: a
 * file in a subfolder such as `examples/lib/`, a package file that is not a numbered book example, or a path outside
 * `verify/` and `packages/`. A leading `./` is accepted.
 */
export function targetOf(path: string): ExerciseTarget | undefined {
  const clean = path.replace(/^\.\//, "");
  const verify = VERIFY_EXAMPLE.exec(clean);
  if (verify) return { path: clean, dir: `verify/${verify[1]}`, id: verify[2] as string, kind: "verify" };
  const pkg = PACKAGE_EXAMPLE.exec(clean);
  if (pkg) return { path: clean, dir: `packages/${pkg[1]}`, id: pkg[2] as string, kind: "package" };
  return undefined;
}

/** The downloadable starter of a harness: the folder name inside the zip, the zip's file name and its public path. */
export interface StarterFile {
  /** The folder the zip unpacks to, such as `buildanagent-pi`. */
  readonly name: string;
  /** The zip's file name, such as `buildanagent-pi.zip`. */
  readonly file: string;
  /** Where the site serves it, such as `/starters/buildanagent-pi.zip`. */
  readonly href: string;
}

/** Names the starter zip of a harness directory such as `verify/pi`. */
export function starterFile(harnessDir: string): StarterFile {
  const name = `buildanagent-${harnessDir.replace(/^verify\//, "").replace(/\//g, "-")}`;
  return { name, file: `${name}.zip`, href: `/starters/${name}.zip` };
}

/** The command that runs one example from the root of a clone, full or sparse. */
export function runCommand(target: ExerciseTarget): string {
  if (target.kind === "verify") {
    return `pnpm --filter ./${target.dir} exec node scripts/run-examples.mjs examples --only ${target.id}`;
  }
  // A package's book examples run as the tests of test/book-examples.test.ts, one test per file.
  return `pnpm --filter ./${target.dir} exec vitest run test/book-examples.test.ts -t ${target.id}.ts`;
}

/**
 * The folders a sparse clone checks out besides the root files. Every runner imports the root `scripts/`, whose
 * transcript writer reads the book's harness table in `apps/manual/src/data/`, and a package example imports our other
 * packages from source, so a package takes all of `packages/`.
 */
export function sparseDirs(target: ExerciseTarget): readonly string[] {
  return [target.kind === "verify" ? target.dir : "packages", "scripts", "apps/manual/src/data"];
}

/**
 * The install a sparse clone runs: the harness or package with its dependencies, and the root's shared tools such as
 * tsx. `--frozen-lockfile` installs the pins CI ran and keeps pnpm from pruning the lockfile to the folders checked out.
 * A package installs every package: its examples load our other packages from source, and those need their own
 * dependencies, which `<dir>...` leaves out when the link is a dev or peer dependency (the harness's link to the SDK).
 */
export function sparseInstallCommand(target: ExerciseTarget): string {
  const selected = target.kind === "verify" ? `./${target.dir}...` : `"./packages/**"`;
  return `pnpm install --frozen-lockfile --filter ${selected} --filter buildanagent`;
}

function cloneRoute(target: ExerciseTarget): Route {
  return {
    id: "clone",
    label: ROUTE_LABELS.clone,
    steps: [
      {
        text: "From the root of your clone, after `pnpm install`, run the exercise's example:",
        command: runCommand(target),
      },
      { text: "To undo your edits, restore the file:", command: `git checkout -- ${target.path}` },
    ],
  };
}

function sparseRoute(target: ExerciseTarget): Route {
  return {
    id: "sparse",
    label: ROUTE_LABELS.sparse,
    steps: [
      {
        text: "Clone the repository without its files, then check out only what this example needs:",
        command: `git clone --filter=blob:none --sparse ${REPOSITORY_URL}`,
      },
      { text: "Enter the clone:", command: "cd buildanagent" },
      {
        text: "Check out the folders the example needs:",
        command: `git sparse-checkout set ${sparseDirs(target).join(" ")}`,
      },
      { text: "Install only what they use:", command: sparseInstallCommand(target) },
      { text: "Run the exercise's example:", command: runCommand(target) },
    ],
  };
}

function zipRoute(target: ExerciseTarget): Route {
  const starter = starterFile(target.dir);
  return {
    id: "zip",
    label: ROUTE_LABELS.zip,
    steps: [
      {
        text: `Download ${starter.file}, the harness with its examples and the runner the book's checks use.`,
        href: starter.href,
      },
      { text: "Unzip it and enter its folder:", command: `unzip ${starter.file} && cd ${starter.name}` },
      { text: "Install its dependencies:", command: "pnpm install" },
      { text: `Edit ${target.path}, then run it:`, command: `pnpm run example ${target.id}` },
    ],
  };
}

/**
 * The routes that run a target's example, in the order the tray shows them. A package example has no starter zip,
 * because it imports our other packages from source, and a route `availability` records as failed is left out.
 */
export function routesFor(target: ExerciseTarget, availability: RouteAvailability = DEFAULT_AVAILABILITY): Route[] {
  const omitted = availability.omitted[target.dir] ?? {};
  const routes = [cloneRoute(target), sparseRoute(target)];
  if (target.kind === "verify") routes.push(zipRoute(target));
  return routes.filter((route) => omitted[route.id] === undefined);
}
