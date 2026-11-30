import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { PanelManifest } from "../src/playground/panel-state.js";

// src/scripts/playground-exercises.ts runs here on the markup the build leaves for an exercise (rehype-exercises.ts),
// in a happy-dom window: which button each file gets, what "Run locally" shows and copies, and what the card holds.

const RUNNABLE = "verify/vercel-ai-sdk/examples/02-tool-loop.ts";
const LOCAL = "verify/claude-agent-sdk/examples/02-custom-tool.ts";
const MANIFEST: PanelManifest = {
  frame: "/playground/frame.html",
  examples: { [RUNNABLE]: { bundle: "/playground/b.js", pin: "ai@7.0.0" } },
};

const BUTTON = (file: string, name: string) =>
  `<button type="button" hidden class="exercise-run" data-exercise-file="${file}" data-exercise-harness="${file.split("/examples/")[0]}" data-exercise-name="${name}"></button>`;

const PAGE = `
<header><p class="chapter-head__label">Chapter 3</p></header>
<ol>
  <li class="exercise">
    <p class="exercise-title"><strong>Print it twice.</strong></p>
    <p>In <code>02-tool-loop.ts</code>${BUTTON(RUNNABLE, "02-tool-loop.ts")} print the greeting <a id="x" href="#y">twice</a>.</p>
    <p class="exercise-step"><span class="exercise-step__label">Predict</span> Decide what it prints.</p>
    <details class="exercise-local"><summary>Run this exercise on your machine</summary></details>
  </li>
  <li class="exercise">
    <strong>Deny it.</strong> In <code>02-custom-tool.ts</code>${BUTTON(LOCAL, "02-custom-tool.ts")}, deny the tool.
  </li>
</ol>`;

let window: Window;
let exercises: typeof import("../src/scripts/playground-exercises.js");

beforeEach(async () => {
  vi.resetModules();
  window = new Window({ url: "https://manual.buildanagent.fyi/tools/" });
  for (const name of ["document", "window", "HTMLElement", "HTMLButtonElement", "MutationObserver"]) {
    vi.stubGlobal(name, window[name as keyof Window]);
  }
  window.document.body.innerHTML = PAGE;
  exercises = await import("../src/scripts/playground-exercises.js");
});

afterEach(async () => {
  await window.happyDOM.close();
  vi.unstubAllGlobals();
});

test("finds each button with the file, harness, name and exercise it belongs to", () => {
  const found = exercises.exerciseButtonsIn(window.document as unknown as Document);
  assert.deepEqual(
    found.map((entry) => [entry.file, entry.harness, entry.name]),
    [
      [RUNNABLE, "verify/vercel-ai-sdk", "02-tool-loop.ts"],
      [LOCAL, "verify/claude-agent-sdk", "02-custom-tool.ts"],
    ],
  );
  assert.equal(found[0]?.item.tagName, "LI");
});

test("a file with a bundle gets Edit & run, named with the file, and opens the playground", () => {
  const [entry] = exercises.exerciseButtonsIn(window.document as unknown as Document);
  assert.ok(entry);
  const opened: unknown[] = [];
  exercises.showExerciseButton(entry, MANIFEST, (request, opener) => opened.push([request.file, opener]));
  assert.equal(entry.button.hidden, false);
  assert.equal(entry.button.textContent, "Edit & run");
  assert.equal(entry.button.getAttribute("aria-label"), "Edit and run 02-tool-loop.ts in the playground");
  entry.button.click();
  assert.deepEqual(opened, [[RUNNABLE, entry.button]]);
});

test("a file with no bundle gets Run locally, which shows the command and copies it", async () => {
  const entry = exercises.exerciseButtonsIn(window.document as unknown as Document)[1];
  assert.ok(entry);
  let copied = "";
  const writeText = async (text: string): Promise<void> => {
    copied = text;
  };
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  exercises.showExerciseButton(entry, MANIFEST, () => assert.fail("a local example does not open the panel"));
  assert.equal(entry.button.textContent, "Run locally");
  assert.equal(entry.button.getAttribute("aria-label"), "Run 02-custom-tool.ts on your machine");
  const group = window.document.getElementById(entry.button.getAttribute("aria-controls") ?? "");
  assert.ok(group);
  assert.equal(group.hidden, true);
  assert.equal(entry.button.getAttribute("aria-expanded"), "false");
  entry.button.click();
  assert.equal(group.hidden, false);
  assert.equal(entry.button.getAttribute("aria-expanded"), "true");
  assert.equal(group.querySelector("code")?.textContent, "pnpm --filter ./verify/claude-agent-sdk test");
  group.querySelector<HTMLButtonElement>(".exercise-pop__copy")?.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(copied, "pnpm --filter ./verify/claude-agent-sdk test");
  assert.equal(group.querySelector("[role=status]")?.textContent, "Copied the command");
  // Escape closes the group and returns focus to the button.
  group.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event);
  assert.equal(group.hidden, true);
  assert.equal(entry.button.getAttribute("aria-expanded"), "false");
});

test("the card names the exercise, copies its steps without buttons, ids or the tray, and goes back", () => {
  const [entry] = exercises.exerciseButtonsIn(window.document as unknown as Document);
  assert.ok(entry);
  let back = 0;
  const card = exercises.exerciseCard(entry, () => back++);
  assert.equal(card.root.querySelector(".exercise-card__label")?.textContent, "Exercise 3.1");
  assert.equal(card.root.querySelector(".exercise-card__title")?.textContent, "Print it twice.");
  const steps = [...card.root.querySelectorAll(".exercise-card__step")].map((step) => step.textContent?.trim());
  assert.deepEqual(steps, ["In 02-tool-loop.ts print the greeting twice.", "Predict Decide what it prints."]);
  assert.equal(card.root.querySelector(".exercise-run"), null);
  assert.equal(card.root.querySelector("[id]"), null);
  assert.equal(card.reset.disabled, true);
  card.root.querySelector<HTMLButtonElement>(".exercise-card__back")?.click();
  assert.equal(back, 1);
});

test("an exercise written as one run of text gives one step, without its bold title", () => {
  const second = exercises.exerciseButtonsIn(window.document as unknown as Document)[1];
  assert.ok(second);
  const card = exercises.exerciseCard(second, () => undefined);
  assert.equal(card.root.querySelector(".exercise-card__label")?.textContent, "Exercise 3.2");
  assert.equal(card.root.querySelector(".exercise-card__title")?.textContent, "Deny it.");
  const steps = [...card.root.querySelectorAll(".exercise-card__step")].map((step) => step.textContent?.trim());
  assert.deepEqual(steps, ["In 02-custom-tool.ts, deny the tool."]);
});
