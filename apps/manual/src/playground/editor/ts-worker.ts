// The playground editor's TypeScript worker (book plan BK25). It runs TypeScript 6.0.3, the last release with a
// JavaScript language service (TypeScript 7 is a native binary), over an in-memory copy of the files the repository's
// own check reads: the harness's types pack (source-pack.ts). @laudebugs/codemirror-ts checks them and carries the
// editor's questions here for its squiggles, completions and hints. The worker starts only when a reader opens the
// playground; its name is the types pack's address.
import { serve, type TypeService } from "@laudebugs/codemirror-ts";
import ts from "typescript-api";
import type { TypesPack } from "../pack-types.js";
import { type PackProject, packProject } from "./pack-project.js";

/** Fetches the harness's types pack and builds the project every example's document opens in. */
async function load(url: string): Promise<PackProject> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the types pack did not load: ${response.status}`);
  return packProject((await response.json()) as TypesPack, ts);
}

const loading = load(self.name);
// `serve` reports a failed load to the page; this keeps the rejection from also counting as unhandled.
loading.catch(() => {});

/** The service of the page's first client, which holds no example: it only reports whether the pack loaded. */
const idle: TypeService = {
  update() {},
  diagnostics: () => [],
  completions: (position) => ({ from: position, to: position, items: [] }),
  hover: () => null,
  dispose() {},
};

serve(
  self,
  async () => {
    await loading;
    return idle;
  },
  {
    // The page names each document, and its group, by its example's path in the pack. All groups share the pack's one
    // project, which outlives them, so a group's dispose does nothing; serve disposes of each document's own service.
    createProject: async () => {
      const examples = await loading;
      return { file: (path) => examples.file(path), dispose() {} };
    },
  },
);
