// The rules for Markdown that ships to npm inside a package's docs/ folder, shared by the docs app's guide test
// (apps/docs/test/package-guides.test.ts) and the pack test (scripts/ci/packages-pack.test.mjs), so the committed guides
// and the packed tarball are held to the same rules.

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

/**
 * The relative link targets in a Markdown text, outside fenced code: every `](target)` whose target has no scheme, no
 * leading `/` and no leading `#`, without its anchor.
 */
export function relativeLinks(markdown) {
  const prose = markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");
  return [...prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)]
    .map((match) => match[1] ?? "")
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith("/") && !target.startsWith("#"))
    .map((target) => target.split("#")[0] ?? "");
}
