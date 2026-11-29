// The shapes of the playground's source packs (source-pack.ts writes them at build time). This module holds no code
// that needs Node, so the editor's browser modules can import it without pulling the build's own code into the page.

/** The virtual folder the repository root maps to inside a pack. */
export const VIRTUAL_ROOT = "/repo";

/** The pack the TypeScript worker reads. */
export interface TypesPack {
  /** File text by virtual path. */
  readonly files: Readonly<Record<string, string>>;
  /** Each link TypeScript followed to its real file, by virtual path: pnpm's node_modules are links. */
  readonly realpaths: Readonly<Record<string, string>>;
  /** The harness's compiler options, as TypeScript 6 parses them, with paths made virtual. */
  readonly options: Readonly<Record<string, unknown>>;
}

/** The pack the in-page compiler reads. */
export interface RuntimePack {
  /** File text by virtual path. A stand-in esbuild loads from a plugin namespace is keyed `<namespace>:<path>`. */
  readonly files: Readonly<Record<string, string>>;
  /** For each importing file, each import specifier it uses and the virtual path it resolved to. */
  readonly resolve: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /**
   * The files whose package.json says they have no side effects, which esbuild may drop when nothing uses them. On
   * disk esbuild reads that from the package.json; a pack has none to read.
   */
  readonly sideEffectFree: readonly string[];
}
