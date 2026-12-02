// The rules for Markdown that ships to npm inside a package's docs/ folder, shared by the docs app's guide test
// (apps/docs/test/package-guides.test.ts) and the pack test (scripts/ci/packages-pack.test.mjs), so the committed guides
// and the packed tarball are held to the same rules.
import path from "node:path";
import { checkLinks, headingAnchorsAtEveryLevel } from "./ci/markdown-links.mjs";
import { prose } from "./markdown-text.mjs";

/** Text that must never ship: a local path, a home folder or something shaped like a credential. */
export const FORBIDDEN_TEXT = [
  { name: "a macOS home folder", pattern: /\/Users\/[\w.-]+/ },
  { name: "a Linux home folder", pattern: /\/home\/[\w.-]+\// },
  { name: "a Windows path", pattern: /[A-Z]:\\[\w\\]/ },
  { name: "a file URL", pattern: /file:\/\// },
  { name: "a temp folder", pattern: /\/(?:private\/)?(?:tmp|var\/folders)\// },
  { name: "an Anthropic key", pattern: /sk-ant-[\w-]{8,}/ },
  { name: "an OpenAI key", pattern: /sk-(?:proj-)?[A-Za-z0-9]{20,}/ },
  { name: "an AWS key id", pattern: /AKIA[0-9A-Z]{16}/ },
  { name: "a GitHub token", pattern: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

/** The names of the forbidden kinds of text that `text` holds, in FORBIDDEN_TEXT's order. */
export function forbiddenText(text) {
  return FORBIDDEN_TEXT.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name);
}

/** An HTML `href` or `src` attribute's value, in a tag the Markdown carries through. */
const HTML_TARGET = /<[a-z][\w-]*\b[^>]*?\s(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
/** A Markdown link's or reference definition's target that starts with one `/`, a path on some site's root. */
const ROOT_TARGET = /\]\(\s*<?(\/(?!\/)[^)\s>]*)|^ {0,3}\[[^\]]+\]:\s*<?(\/(?!\/)\S*?)>?(?:\s|$)/g;
const CODE_SPAN = /``(?:[^`]|`(?!`))*?``|`[^`\n]*`/g;

const isExternal = (target) => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");

/**
 * What is wrong with the links of the shipped files, one line each. `files` maps each path in the tarball (`docs/…`,
 * `README.md`, `llms.txt`) to its text; `scan` names the files whose links are read, by default every `.md` and `.txt`
 * file. A relative link, reference definition, HTML `href` or `src` must reach a shipped file, and an anchor into a
 * shipped Markdown file must name one of its headings, by GitHub's slug (markdown-links.mjs, which `pnpm check:links`
 * runs). A link that starts with one `/` names a path on some site's root, which no tarball has, so it is wrong too.
 */
export function shippedLinkProblems(
  files,
  scan = [...files.keys()].filter((file) => file.endsWith(".md") || file.endsWith(".txt")),
) {
  const problems = checkLinks(files, scan).map(({ file, line, message }) => `${file}:${line}: ${message}`);
  for (const file of scan) {
    prose(files.get(file) ?? "").forEach((raw, index) => {
      const line = raw.replace(CODE_SPAN, (span) => " ".repeat(span.length));
      const where = `${file}:${index + 1}`;
      for (const match of line.matchAll(ROOT_TARGET)) problems.push(`${where}: ${match[1] ?? match[2]} is a root path`);
      for (const match of line.matchAll(HTML_TARGET)) {
        const target = match[1] ?? match[2] ?? "";
        if (target === "" || isExternal(target)) continue;
        if (target.startsWith("/")) {
          problems.push(`${where}: ${target} is a root path`);
          continue;
        }
        const [pathPart = "", anchor] = target.split("#");
        const resolved =
          pathPart === "" ? file : path.posix.normalize(path.posix.join(path.posix.dirname(file), pathPart));
        if (!files.has(resolved)) problems.push(`${where}: ${target}: no shipped file at ${resolved}`);
        else if (anchor !== undefined && resolved.endsWith(".md")) {
          const anchors = headingAnchorsAtEveryLevel(files.get(resolved) ?? "").map((heading) => heading.anchor);
          if (!anchors.includes(anchor))
            problems.push(`${where}: ${target}: no heading in ${resolved} is "#${anchor}"`);
        }
      }
    });
  }
  return problems;
}
