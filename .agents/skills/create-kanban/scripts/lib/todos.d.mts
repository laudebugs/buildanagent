// Types for todos.mjs. They are written by hand.
export type TodoState = "ready" | "ongoing" | "done";

export interface Todo {
  /** The id in the table's ID row, such as "D2a". Empty when the table has none. */
  id: string;
  title: string;
  /** The folder the file sits in. */
  state: TodoState;
  /** The Status row of the table; it should equal `state`. */
  tableStatus: string;
  /** The first word of the Size row, normally "S", "M" or "L", or an empty string when the row is missing. */
  size: string;
  /** The ids that the "Depends on" cell names, linked or bare, without the todo's own id. */
  deps: string[];
  /** The raw "Depends on" cell. */
  depsCell: string;
  /** A message when the Depends on cell holds text that is not todo ids, else an empty string. */
  depsProblem: string;
  /** The "Claimed by" row, or an empty string when it says None or is missing. */
  claimedBy: string;
  /** "<state>/<file name>", relative to docs/todos. */
  file: string;
}

export interface Track { prefix: string; label: string }

export declare const escapeRegExp: (s: string) => string;

export interface BoardConfig {
  projectName: string;
  idPattern: string;
  tracks: Track[];
  mainBranch: string;
  claimBranchPrefix: string;
  states: readonly TodoState[];
  theme: {
    light: Record<string, string> | null;
    dark: Record<string, string> | null;
    fontFamily: string;
    monoFontFamily: string;
    fontStylesheet: string;
    fonts?: Record<string, unknown>;
    type?: Record<string, unknown>;
    radius?: unknown;
    density?: string;
    components?: Record<string, unknown>;
    modeSwitch?: Record<string, unknown>;
  };
  sessionNames: string[];
  managerName: string;
  ownerLabel: string;
  ownerDecisions: boolean;
  storageKey: string;
}

export interface IdTools {
  TODO_FILE: RegExp;
  ID_ONLY: RegExp;
  ID_PREFIX: RegExp;
  ID_IN_TEXT: RegExp;
  trackOf(id: string): string;
  compare(a: string, b: string): number;
  trackLabel(prefix: string): string;
}

export const STATES: readonly TodoState[];
export const DEFAULT_ID_PATTERN: string;
export const DEFAULT_THEME: BoardConfig["theme"];
export function loadConfig(root: string): { config: BoardConfig; problems: string[] };
export function makeIds(config: BoardConfig): IdTools;
export function todoTools(config: BoardConfig): {
  ids: IdTools;
  TODO_FILE: RegExp;
  todoIdOfFile(fileName: string): string | null;
  parseTodo(text: string, state: TodoState, fileName: string): Todo;
  readTodos(todosDir: string): { todos: Todo[]; problems: string[] };
};
