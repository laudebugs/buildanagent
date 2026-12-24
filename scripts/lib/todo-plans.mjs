// How plans and todos refer to each other, and how a todo is named. Zero dependencies; used by
// scripts/check-todos.mjs, scripts/todo-claim.mjs and scripts/ci/todo-ids.mjs.
// A todo names its plan by a link in its Plan row. A plan names its todos by bare ID, never by a link into a
// state folder: the todo moves between folders, so such a link breaks and makes open PRs conflict.
// The file is not named todos.mjs because the create-kanban skill copies its own todos.mjs into scripts/lib/.

/** The todo state folders under docs/todos/, in board order. */
export const STATES = ["ready", "ongoing", "done"];

/**
 * The source of the pattern for a todo ID: a capital letter for the plan or round, a number, and an optional split
 * suffix of a letter and then a digit, as in `B4`, `B4a` and `L12g1`. It is a string so each caller can anchor it.
 */
export const TODO_ID_SOURCE = String.raw`[A-Z]\d+[a-z]?\d?`;

/**
 * The plan a todo belongs to: the slug of the first `docs/plans/<slug>.md` link in its Plan cell, whether the
 * link is written from the todo (`../../plans/<slug>.md`) or from the repository root. Empty when the cell links
 * no plan, such as "None" or prose.
 */
export function planSlugOfCell(planCell) {
  const link = planCell.match(/(?:docs\/|\.\.\/\.\.\/)plans\/([a-z0-9-]+)\.md/);
  return link?.[1] ?? "";
}

/**
 * A Markdown link into a todo state folder; its target is group 1. Matches "](../todos/ready/B4-thing.md)", but not
 * "](../mytodos/ready/a.md)": "todos" must be a whole path segment.
 */
const TODO_FOLDER_LINK = new RegExp(String.raw`\]\(((?:[^)\s]*\/)?todos\/(?:${STATES.join("|")})\/[^)\s]*)\)`, "g");

/** A link to a state folder itself or to its README, such as the scaffold's wishlist in ready/README.md: neither moves. */
const FOLDER_OR_README = /todos\/[a-z]+\/(?:README\.md)?(?:#.*)?$/;

/** The line that opens a fenced code block: its fence character, repeated three times or more, is group 1. */
const FENCE_OPENING = /^\s*(`{3,}|~{3,})/;

/** A fence with nothing after it. Only such a line closes a block: in CommonMark, ```js inside a block is code. */
const BARE_FENCE = /^\s*(`{3,}|~{3,})\s*$/;

/**
 * The Markdown links in a plan's text whose target is a todo inside a state folder, with their 1-based line
 * numbers. A path in a code span or a fenced code block is not a link, so it is not reported.
 */
export function todoFolderLinks(planText) {
  const found = [];
  // The fence that opened the block we are in, or "" outside a block. Only a bare fence of the same character, at
  // least as many times, closes it, so a ``` line inside a ~~~ block is part of the block.
  let openFence = "";
  planText.split("\n").forEach((line, index) => {
    const fence = line.match(FENCE_OPENING)?.[1] ?? "";
    if (openFence === "" && fence !== "") {
      openFence = fence;
      return;
    }
    if (openFence !== "") {
      if (BARE_FENCE.test(line) && fence[0] === openFence[0] && fence.length >= openFence.length) {
        openFence = "";
      }
      return;
    }
    const withoutCodeSpans = line.replace(/`[^`]*`/g, "");
    for (const link of withoutCodeSpans.matchAll(TODO_FOLDER_LINK)) {
      const target = link[1];
      if (!FOLDER_OR_README.test(target)) {
        found.push({ line: index + 1, target });
      }
    }
  });
  return found;
}
