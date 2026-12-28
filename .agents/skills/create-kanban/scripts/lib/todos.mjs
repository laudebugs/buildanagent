// Shared by the index script, the board script and the watch script: the configuration (docs/todos/board.config.json) and the
// reader of the todo files under docs/todos/{ready,ongoing,done}. A change to the todo table is made once, here.
// The types are in todos.d.mts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const STATES = ["ready", "ongoing", "done"];
/** A README.md in a state folder indexes the folder; it is not a todo. */
export const isTodoFile = (fileName) => fileName.endsWith(".md") && fileName !== "README.md";

// Escapes a string for use inside a RegExp source.
export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const DEFAULT_ID_PATTERN = "[A-Z]{1,3}\\d{1,3}[a-z]?";

// A neutral palette. The page derives its other colours from these with color-mix(). Any key of the page's own token set
// (for example "surfaceHigh" or "onPrimaryContainer") may be added to theme.light or theme.dark to override the derived value.
export const DEFAULT_THEME = {
  light: { primary: "#2457c5", onPrimary: "#ffffff", accent: "#b45309", success: "#15803d", error: "#b91c1c", surface: "#f6f7f9", card: "#ffffff", text: "#1b1f26" },
  dark: { primary: "#8ab4ff", onPrimary: "#0b1b3a", accent: "#f5b36b", success: "#6fd08c", error: "#ff8a80", surface: "#14161a", card: "#1c1f25", text: "#e6e8ec" },
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  monoFontFamily: "ui-monospace, Menlo, Consolas, monospace",
  fontStylesheet: "",
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Reads docs/todos/board.config.json under `root` and fills in the defaults. Never throws: a missing file gives the defaults,
 * and a file that cannot be used gives the defaults plus a message in `problems`.
 */
export function loadConfig(root) {
  const problems = [];
  let raw = {};
  const path = join(root, "docs/todos/board.config.json");
  if (existsSync(path)) {
    try {
      raw = JSON.parse(readFileSync(path, "utf8"));
      if (!isObject(raw)) throw new TypeError("the file must hold one object");
    } catch (e) {
      raw = {};
      problems.push(`docs/todos/board.config.json could not be used (${e.message}), so the defaults apply.`);
    }
  } else {
    problems.push("docs/todos/board.config.json was not found, so the defaults apply.");
  }
  const str = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
  const tracks = (Array.isArray(raw.tracks) ? raw.tracks : [])
    .filter((t) => isObject(t) && typeof t.prefix === "string" && /^[A-Za-z]+$/.test(t.prefix))
    .map((t) => ({ prefix: t.prefix, label: str(t.label, t.prefix) }));
  if (Array.isArray(raw.tracks) && tracks.length !== raw.tracks.length) problems.push("board.config.json: a track needs a prefix of letters and a label, and the entries that lack one are ignored.");
  let idPattern = str(raw.idPattern, "");
  if (!idPattern) {
    idPattern = tracks.length ? `(?:${tracks.map((t) => t.prefix).sort((a, b) => b.length - a.length).join("|")})\\d{1,3}[a-z]?` : DEFAULT_ID_PATTERN;
  }
  try { new RegExp(`^(${idPattern})$`); } catch (e) {
    problems.push(`board.config.json: idPattern is not a valid regular expression (${e.message}), so the default applies.`);
    idPattern = DEFAULT_ID_PATTERN;
  }
  const projectName = str(raw.projectName, "Project");
  // The theme is read by lib/theme.mjs. Here only the two modes are settled: an absent mode takes the neutral default, an explicit
  // null switches the mode off (a project with only one mode ships only that mode).
  const rt = isObject(raw.theme) ? raw.theme : {};
  const mode = (name) => (rt[name] === null ? null : isObject(rt[name]) ? rt[name] : { ...DEFAULT_THEME[name] });
  const theme = { ...rt, light: mode("light"), dark: mode("dark") };
  if (!theme.light && !theme.dark) {
    problems.push("board.config.json: theme.light and theme.dark are both null, so the neutral light and dark themes apply.");
    theme.light = { ...DEFAULT_THEME.light }; theme.dark = { ...DEFAULT_THEME.dark };
  }
  const config = {
    projectName,
    idPattern,
    tracks,
    mainBranch: str(raw.mainBranch, "main"),
    claimBranchPrefix: str(raw.claimBranchPrefix, "todo/"),
    states: STATES,
    theme,
    sessionNames: (Array.isArray(raw.sessionNames) ? raw.sessionNames : []).filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim()),
    managerName: str(raw.managerName, ""),
    ownerLabel: str(raw.ownerLabel, "the owner"),
    ownerDecisions: raw.ownerDecisions !== false,
    storageKey: str(raw.storageKey, `${slug(projectName)}-board-answers-v1`),
  };
  return { config, problems };
}

/**
 * The tools that depend on the id pattern and the tracks. `trackOf(id)` is the leading letters of the id; `compare` orders
 * ids by the position of their track in the config (unknown tracks last, by prefix), then by number, then by text.
 */
export function makeIds(config) {
  const TODO_FILE = new RegExp(`^(${config.idPattern})-.+\\.md$`);
  const ID_ONLY = new RegExp(`^(?:${config.idPattern})$`);
  const ID_PREFIX = new RegExp(`^(${config.idPattern})-`);
  const ID_IN_TEXT = new RegExp(`\\b(${config.idPattern})\\b`, "g");
  const trackOf = (id) => (String(id).match(/^[A-Za-z]+/) || [""])[0];
  const rank = (id) => {
    const p = trackOf(id), i = config.tracks.findIndex((t) => t.prefix === p);
    return i >= 0 ? i : config.tracks.length;
  };
  // The number of an id is its last run of digits, so a hyphen in PROJ-12 is not read as a minus sign.
  const num = (id) => parseInt((String(id).match(/(\d+)(?!.*\d)/) || ["0"])[1], 10);
  const compare = (a, b) => rank(a) - rank(b) || trackOf(a).localeCompare(trackOf(b)) || num(a) - num(b) || a.localeCompare(b);
  const trackLabel = (prefix) => config.tracks.find((t) => t.prefix === prefix)?.label ?? prefix;
  return { TODO_FILE, ID_ONLY, ID_PREFIX, ID_IN_TEXT, trackOf, compare, trackLabel };
}

/** The todo reader for one configuration. */
export function todoTools(config) {
  const ids = makeIds(config);

  /** The todo id that a file name carries, or null when the name is not a todo file name. */
  const todoIdOfFile = (fileName) => fileName.match(ids.TODO_FILE)?.[1] ?? null;

  /**
   * Reads one todo file. `state` is the folder the file sits in, and `fileName` its name inside that folder.
   * `deps` holds the todos that the "Depends on" cell links to, plus any bare id outside a link, without the todo itself.
   * `claimedBy` is empty when the "Claimed by" row says None or is missing.
   */
  function parseTodo(text, state, fileName) {
    const field = (name) => {
      const m = text.match(new RegExp(`^\\|\\s*${name}\\s*\\|\\s*(.*?)\\s*\\|\\s*$`, "m"));
      return m ? m[1] : "";
    };
    const id = field("ID").replace(/`/g, "");
    const depsCell = field("Depends on");
    const linked = [...depsCell.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]?.split("/").pop()?.match(ids.ID_PREFIX)?.[1] ?? null);
    // Bare ids count only when the rest of the cell (links removed) is nothing but ids, separated by commas, semicolons,
    // slashes, spaces or the word "and". Prose such as "T3 once the API is stable" is not read, and is reported.
    const rest = depsCell.replace(/\[[^\]]*\]\([^)]*\)/g, " ").replace(/`/g, "").trim();
    const tokens = rest.split(/[\s,;/&]+/).filter((t) => t && !/^and$/i.test(t));
    const onlyIds = tokens.every((t) => ids.ID_ONLY.test(t));
    const bare = onlyIds ? tokens : [];
    const depsProblem = !onlyIds && !/^none$/i.test(rest) ? `the Depends on cell holds text that is not todo ids ("${rest.slice(0, 60)}"), so only linked ids count` : "";
    const claim = field("Claimed by").replace(/`/g, "");
    return {
      id,
      title: (text.match(/^#\s+[^:]+:\s*(.+)$/m) || [, ""])[1].trim(),
      state,
      tableStatus: field("Status").replace(/`/g, ""),
      size: field("Size").split(/[\s(]/)[0],
      deps: [...new Set([...linked.filter(Boolean), ...bare])].filter((d) => d !== id),
      depsCell,
      depsProblem,
      claimedBy: !claim || /^none$/i.test(claim) ? "" : claim,
      file: `${state}/${fileName}`,
    };
  }

  /**
   * Reads every todo file under `todosDir`. The folder of a file is its state. The problems are the ones a single file can
   * have: no id in the table, Depends on text that is not ids, an id that does not match idPattern, a file name that does not start with the id, and a Status
   * that differs from the folder.
   */
  function readTodos(todosDir) {
    const todos = [];
    const problems = [];
    for (const state of STATES) {
      const dir = join(todosDir, state);
      if (!existsSync(dir)) continue;
      for (const fileName of readdirSync(dir).filter(isTodoFile).sort()) {
        const todo = parseTodo(readFileSync(join(dir, fileName), "utf8"), state, fileName);
        const where = `${state}/${fileName}`;
        if (!todo.id) problems.push(`${where}: no ID in the table`);
        else if (!ids.ID_ONLY.test(todo.id)) problems.push(`${where}: the ID ${todo.id} does not match idPattern ${config.idPattern} in board.config.json`);
        else if (!fileName.startsWith(`${todo.id}-`)) problems.push(`${where}: file name does not start with ${todo.id}-`);
        if (todo.tableStatus !== state) problems.push(`${where}: Status is "${todo.tableStatus}" but the folder is ${state}`);
        if (todo.depsProblem) problems.push(`${where}: ${todo.depsProblem}`);
        todos.push(todo);
      }
    }
    return { todos, problems };
  }

  return { ids, TODO_FILE: ids.TODO_FILE, todoIdOfFile, parseTodo, readTodos };
}
