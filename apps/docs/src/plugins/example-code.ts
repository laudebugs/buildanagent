/**
 * Code blocks that come from tested example files. A page writes a fence such as
 * ` ```ts file="packages/sdk/examples/order-agent.ts" region="run" `, and the build replaces the fence's body with that
 * region of the file, so the docs never show code that no longer runs. A test runs every file the docs may show, so
 * only three kinds are allowed: a file under a package's `examples/` folder
 * ([examples guideline](../../../../docs/guidelines/examples.md)), a transcript under its `transcripts/` folder and its
 * `AGENTS.md` snippet, `docs/agents-snippet.md`. A ` ```console file="packages/cli/transcripts/help.txt" ` fence shows a
 * transcript of a terminal session, which a test of that package re-runs and compares. A snippet ships in the package's
 * tarball, and test/agent-snippets.test.ts checks it against the page that shows it.
 *
 * A fence may also name an output file, ` ```ts file="…" output="packages/sdk/examples/output/order-agent.txt" `, and
 * the page then shows what the example printed or returned below its code (example-file.ts). The package's example test
 * writes that file and fails while the committed copy differs (scripts/example-output.ts). An empty fence with only an
 * `output` attribute shows the output alone, for a page that already showed the code.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository's root, which every `file=` path is relative to. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** What a fence's meta string asked for. */
export interface ExampleRef {
  readonly file: string;
  readonly region?: string;
}

/** An output file: what an example printed, under its package's `examples/output/` folder. */
const OUTPUT_PATH = /^packages\/([\w-]+)\/examples\/output\/[\w-]+\.txt$/;
/** The title of the panel that shows an output, which labels it for a screen reader and heads it in a twin. */
export const OUTPUT_TITLE = "Output";

/**
 * The pattern of one `name="value"` attribute in a fence's meta string, with the value as group 1. Every reader of
 * the `file`, `region` and `output` attributes, the render-inputs list included, uses it, so they agree on the syntax.
 */
export function attributePattern(name: "file" | "region" | "output", flags = ""): RegExp {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`, flags);
}

const attribute = (meta: string | null | undefined, name: "file" | "region" | "output") =>
  attributePattern(name).exec(meta ?? "")?.[1];

/** The output file a fence's meta string names, or `undefined` when it names none. */
export function parseOutputRef(meta: string | null | undefined): string | undefined {
  return attribute(meta, "output");
}

/** Whether `path` is `dir` or sits under it. */
const isInside = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);

/** The real path of `file`, a path from `root`, with a message that names the file when it does not exist. */
function realPathOf(root: string, file: string): string {
  try {
    return realpathSync(resolve(root, file.split("/").join(sep)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error(`${file}, which a fence names, does not exist`);
  }
}

/**
 * Reads `file`, a path from `root`, after checking that the file it reaches stays under `within`, a folder below
 * `root`. A path's text can name a file inside the repository while a symbolic link on the way leads outside it, so the
 * check reads the real path, with every link resolved.
 */
function readInside(root: string, file: string, within: string): string {
  const real = realPathOf(root, file);
  const folder = realpathSync(resolve(root, within.split("/").join(sep)));
  if (!isInside(real, folder)) throw new Error(`${file} leads outside ${within}/ through a symbolic link`);
  return readFileSync(real, "utf8");
}

/**
 * The text of the output file `file`, without its final newline. Throws when the path is not under a package's
 * `examples/output/` folder, when the file is a symbolic link or leads outside its package's `examples/` folder, and
 * when it is empty. `root` is the repository's root; a test passes its own.
 */
export function outputSource(file: string, root = REPO_ROOT): string {
  const pkg = OUTPUT_PATH.exec(file)?.[1];
  if (pkg === undefined) throw new Error(`${file} is not a .txt file under a package's examples/output/ folder`);
  // Checked first, so a missing file gets the message that names it rather than lstat's own error.
  realPathOf(root, file);
  if (lstatSync(resolve(root, file.split("/").join(sep))).isSymbolicLink()) {
    throw new Error(`${file} is a symbolic link; an output file must be the file the test wrote`);
  }
  const text = readInside(root, file, `packages/${pkg}/examples`).replace(/\n$/, "");
  if (text.trim() === "") throw new Error(`${file} is empty`);
  return text;
}

/**
 * The meta string of the panel that shows an output: a terminal frame, whose title labels it, with long lines
 * wrapped, so a narrow screen and a printed page show every character without a scroll bar.
 */
export const OUTPUT_META = `frame="terminal" title="${OUTPUT_TITLE}" wrap`;

const EXAMPLE_FILE = "examples/[\\w./-]+\\.ts";
const TRANSCRIPT_FILE = "transcripts/[\\w-]+\\.txt";
const SNIPPET_FILE = "docs/agents-snippet\\.md";
/** A file the docs may show: an example program, a transcript or the `AGENTS.md` snippet, under a package's folder. */
const SHOWABLE_PATH = new RegExp(`^packages/[\\w-]+/(?:${EXAMPLE_FILE}|${TRANSCRIPT_FILE}|${SNIPPET_FILE})$`);
const TRANSCRIPT_PATH = new RegExp(`^packages/[\\w-]+/${TRANSCRIPT_FILE}$`);

/** Whether `file` is a transcript of a terminal session, not an example program. */
export function isTranscript(file: string): boolean {
  return TRANSCRIPT_PATH.test(file);
}

/** The `file` and `region` of a fence's meta string, or `undefined` when it names no file. */
export function parseExampleRef(meta: string | null | undefined): ExampleRef | undefined {
  const file = attribute(meta, "file");
  if (file === undefined) return undefined;
  const region = attribute(meta, "region");
  return region === undefined ? { file } : { file, region };
}

/** What a fence shows: an example's code, its output, or both. */
export type ShownFence =
  | { readonly ref: ExampleRef; readonly output?: string }
  | { readonly ref?: undefined; readonly output: string };

/**
 * What a fence with the meta string `meta` and the body `code` shows, or `undefined` for a fence that names no file
 * and no output. Throws on the two misuses of `output`: on a transcript, which shows its own output, and on a fence
 * with no `file` whose body holds text, which the output would replace without a sign. The remark plugin and the twin
 * flattener both call it, so a page renders and flattens under the same rules.
 */
export function parseShownFence(meta: string | null | undefined, code: string): ShownFence | undefined {
  const ref = parseExampleRef(meta);
  const output = parseOutputRef(meta);
  if (ref === undefined) {
    if (output === undefined) return undefined;
    if (code.trim() !== "") throw new Error(`the output-only fence for ${output} must be empty`);
    return { output };
  }
  if (output !== undefined && isTranscript(ref.file)) {
    throw new Error(`${ref.file} is a transcript, which shows its own output; it takes no output= attribute`);
  }
  return output === undefined ? { ref } : { ref, output };
}

/** The lines of a `// #region name` block, without the markers. */
function regionLines(lines: readonly string[], name: string, file: string): string[] {
  const start = lines.findIndex((line) => line.trim() === `// #region ${name}`);
  if (start === -1) throw new Error(`${file} has no region named ${name}`);
  const end = lines.findIndex((line, index) => index > start && line.trim() === "// #endregion");
  if (end === -1) throw new Error(`${file}: the region ${name} is never closed`);
  // The first end marker closes the region, so a region that holds another would be cut short without a sign.
  if (lines.slice(start + 1, end).some((line) => line.trim().startsWith("// #region"))) {
    throw new Error(`${file}: the region ${name} holds another region, which the docs can't show`);
  }
  return lines.slice(start + 1, end);
}

/** Removes the markers that other readers of an example file use, and the indent every line shares. */
function tidy(lines: readonly string[]): string {
  const clean = lines
    .filter((line) => !/^\s*\/\/ #(?:end)?region\b/.test(line))
    .map((line) => line.replace(/\s*\/\/ book:note\b.*$/, ""));
  const indent = Math.min(
    ...clean.filter((line) => line.trim() !== "").map((line) => /^ */.exec(line)?.[0].length ?? 0),
  );
  return clean
    .map((line) => line.slice(indent))
    .join("\n")
    .trim();
}

/** The code `ref` names. Throws when the path is not an example or transcript file or the region is missing. */
export function exampleSource(ref: ExampleRef, root = REPO_ROOT): string {
  if (!SHOWABLE_PATH.test(ref.file) || ref.file.split("/").includes("..")) {
    throw new Error(
      `${ref.file} is not a file under a package's examples/ or transcripts/ folder, nor its docs/agents-snippet.md`,
    );
  }
  // The package's own folder bounds a link, so an example can't show a file from outside the repository.
  const pkg = ref.file.split("/").slice(0, 2).join("/");
  return codeOf(readInside(root, ref.file, pkg), ref);
}

/** The code `ref` names in `text`, the content of its file. */
export function codeOf(text: string, ref: ExampleRef): string {
  const lines = text.split("\n");
  const code = tidy(ref.region === undefined ? lines : regionLines(lines, ref.region, ref.file));
  if (code === "")
    throw new Error(`${ref.file}${ref.region === undefined ? "" : `, region ${ref.region}`} holds no code`);
  return code;
}

/**
 * A fence's meta string with its `file` and `region` attributes removed and a `title` of the file's name added, so the
 * attributes that Starlight reads, such as a line highlight or a title of the page's own, stay.
 */
export function rewriteMeta(meta: string | null | undefined, ref: ExampleRef): string {
  const rest = (meta ?? "")
    .replace(attributePattern("file"), " ")
    .replace(attributePattern("region"), " ")
    .replace(attributePattern("output"), " ")
    .trim();
  // A transcript is a terminal session, which a title such as `help.txt` would only mislabel.
  if (isTranscript(ref.file) || /(?:^|\s)title=/.test(rest)) return rest;
  return `${rest} title="${exampleTitle(ref)}"`.trim();
}

/** The title a fence shows: the file's name, never its path. */
export function exampleTitle(ref: ExampleRef): string {
  return basename(ref.file);
}
