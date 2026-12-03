// A @typescript/vfs environment answers @laudebugs/codemirror-ts's questions about one example. The package's own
// service holds one source file and the types of its packages. An example here also imports its harness's modules
// through pnpm's links, which the types pack records, so the playground supplies the service itself.
import type { TypeProject } from "@laudebugs/codemirror-ts";
import type { VirtualTypeScriptEnvironment } from "@typescript/vfs";
import type ts from "typescript-api";

// The word being typed, replaced by a chosen completion where TypeScript names no span of its own.
const WORD_BEFORE = /#?[\p{ID_Continue}$‌‍]*$/u;

// TypeScript offers every global and keyword after a few letters. The list keeps what the code around the cursor
// declares and the members of a value (sort keys below "15"), and, of the rest, these built-ins.
const BUILT_INS = new Set(
  (
    "Array ArrayBuffer Atomics BigInt BigInt64Array BigUint64Array Blob Boolean DataView Date Deno Error " +
    "Float32Array Float64Array FormData Function Infinity Int16Array Int32Array Int8Array Intl JSON Map Math NaN " +
    "Number Object Promise RegExp Request Response Set String Symbol TextDecoder TextEncoder URL URLPattern " +
    "URLSearchParams Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakSet atob btoa clearInterval " +
    "clearTimeout crypto decodeURI decodeURIComponent encodeURI encodeURIComponent escape fetch isFinite isNaN " +
    "parseFloat parseInt performance setInterval setTimeout undefined unescape"
  ).split(" "),
);

/** The service the package's worker asks about one document: every question it can put, answered or left empty. */
export type ExampleService = ReturnType<TypeProject["file"]>;

/** A service for the example at `path`, a file the environment's types pack holds. */
export function typeService(env: VirtualTypeScriptEnvironment, compiler: typeof ts, path: string): ExampleService {
  // @typescript/vfs is typed against the repository's TypeScript 7; the environment was made with this compiler.
  const language = env.languageService as unknown as ts.LanguageService;
  let source = env.sys.readFile(path) ?? "";
  // The environment drops a file whose text is empty, so an emptied editor keeps a space.
  const write = () => env.createFile(path, source || " ");
  // A file of the pack is not part of the program until it is written.
  write();
  // A position from before an edit may lie past the end; TypeScript throws on one.
  const inside = (position: number) => position >= 0 && position <= source.length;
  const severity = (category: ts.DiagnosticCategory) => {
    if (category === compiler.DiagnosticCategory.Error) return "error";
    return category === compiler.DiagnosticCategory.Warning ? "warning" : "info";
  };
  const text = (parts: ts.SymbolDisplayPart[] | undefined) => compiler.displayPartsToString(parts);
  return {
    update(next) {
      source = next;
      write();
    },
    diagnostics() {
      return [...language.getSyntacticDiagnostics(path), ...language.getSemanticDiagnostics(path)].map((item) => {
        const from = Math.min(item.start ?? 0, source.length);
        return {
          from,
          to: Math.min(from + (item.length ?? 0), source.length),
          severity: severity(item.category),
          message: compiler.flattenDiagnosticMessageText(item.messageText, "\n"),
          code: item.code,
        };
      });
    },
    completions(position) {
      if (!inside(position)) return { from: position, to: position, items: [] };
      const found = language.getCompletionsAtPosition(path, position, {});
      // Inside a string TypeScript gives the span to replace; for a name it says where the name starts.
      const string = found?.entries.find((entry) => entry.replacementSpan)?.replacementSpan;
      const name = found?.optionalReplacementSpan;
      let from = position - (WORD_BEFORE.exec(source.slice(0, position))?.[0].length ?? 0);
      let to = position;
      if (string && string.start <= position) {
        from = string.start;
        to = string.start + string.length;
      } else if (name && name.start <= position) {
        from = name.start;
      }
      return {
        from,
        to,
        items: (found?.entries ?? [])
          .filter((entry) => entry.kind !== "warning" && (entry.sortText < "15" || BUILT_INS.has(entry.name)))
          .map(({ name, kind, sortText }) => ({ label: name, kind, sortText })),
      };
    },
    hover(position) {
      if (!inside(position)) return null;
      const info = language.getQuickInfoAtPosition(path, position);
      if (!info) return null;
      return {
        from: info.textSpan.start,
        to: info.textSpan.start + info.textSpan.length,
        text: text(info.displayParts),
        documentation: text(info.documentation),
      };
    },
    // The editor asks for none of these: editor.ts switches some off, the rest are off by default, and the pack
    // already holds every package.
    queries: () => [],
    details: () => null,
    signatureHelp: () => null,
    definition: () => [],
    addFile: () => false,
    imports: () => [],
    dispose() {},
  };
}
