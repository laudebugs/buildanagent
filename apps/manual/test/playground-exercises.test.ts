import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { PanelManifest } from "../src/playground/panel-state.js";

// src/scripts/playground-exercises.ts runs here on the markup the build leaves for an exercise (rehype-exercises.ts),
// in a happy-dom window: which button each file gets, what "Run locally" shows and copies, and what the card holds.

const RUN_LOCAL =
  "pnpm --filter ./verify/claude-agent-sdk exec node scripts/run-examples.mjs examples --only 02-custom-tool";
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
  const group = window.document.getElementById(
    entry.button.getAttribute("aria-controls") ?? "",
  ) as unknown as HTMLElement | null;
  assert.ok(group);
  assert.equal(group.hidden, true);
  assert.equal(entry.button.getAttribute("aria-expanded"), "false");
  entry.button.click();
  assert.equal(group.hidden, false);
  assert.equal(entry.button.getAttribute("aria-expanded"), "true");
  assert.equal(group.querySelector("code")?.textContent, RUN_LOCAL);
  group.querySelector<HTMLButtonElement>(".exercise-pop__copy")?.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(copied, RUN_LOCAL);
  assert.equal(group.querySelector("[role=status]")?.textContent, "Copied the command");
  // A press on the button's own text or icon closes it, and the click that follows must not open it again.
  const label = entry.button.querySelector("span") as unknown as HTMLElement;
  label.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
  assert.equal(group.hidden, false, "a press on the button is the button's to handle");
  entry.button.click();
  assert.equal(group.hidden, true);
  entry.button.click();
  assert.equal(group.hidden, false);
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
  assert.equal(card.root.querySelector("a"), null, "a link to the page would scroll it behind the panel");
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

const TRAY = `<details class="exercise-local"><summary>Run this exercise on your machine</summary><div class="exercise-local__routes">
  <section class="exercise-local__route" data-route="clone"><p class="exercise-local__label">I have a clone</p><ol><li><pre class="exercise-local__command"><code>run it</code></pre></li></ol></section>
  <section class="exercise-local__route" data-route="sparse"><p class="exercise-local__label">Clone only this</p><ol><li><pre class="exercise-local__command"><code>sparse it</code></pre></li></ol></section>
  <section class="exercise-local__route" data-route="zip"><p class="exercise-local__label">Download zip</p><ol><li><pre class="exercise-local__command"><code>zip it</code></pre></li></ol></section>
</div></details>`;

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const doc = () => window.document as unknown as Document;

const routesShown = () =>
  [...doc().querySelectorAll(".exercise-local__route")]
    .filter((section) => !(section as unknown as HTMLElement).hidden)
    .map((section) => (section as unknown as HTMLElement).dataset.route);

test("the tray shows the sparse clone first, switches by button, remembers the choice and copies a command", async () => {
  window.document.body.innerHTML = `<ol><li class="exercise">${TRAY}</li><li class="exercise">${TRAY}</li></ol>`;
  const store = fakeStorage();
  exercises.enhanceTrays(window.document as unknown as Document, store);
  assert.deepEqual(routesShown(), ["sparse", "sparse"]);
  const choices = [...doc().querySelectorAll<HTMLButtonElement>(".exercise-local__choice")];
  assert.deepEqual(
    choices.slice(0, 3).map((choice) => choice.textContent),
    ["I have a clone", "Clone only this", "Download zip"],
  );
  assert.deepEqual(
    choices.slice(0, 3).map((choice) => choice.getAttribute("aria-pressed")),
    ["false", "true", "false"],
  );
  choices[2]?.click();
  assert.deepEqual(routesShown(), ["zip", "zip"], "the choice applies to every tray");
  assert.equal(store.data.get("manual-exercise-route"), "zip");
  let copied = "";
  const writeText = async (text: string): Promise<void> => {
    copied = text;
  };
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  doc().querySelector<HTMLButtonElement>(".exercise-local__copy")?.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(copied, "run it");
});

test("a stored route is shown when the tray offers it, and ignored when it does not", () => {
  window.document.body.innerHTML = `<ol><li class="exercise">${TRAY}</li></ol>`;
  exercises.enhanceTrays(window.document as unknown as Document, fakeStorage({ "manual-exercise-route": "clone" }));
  assert.deepEqual(routesShown(), ["clone"]);
  window.document.body.innerHTML = `<ol><li class="exercise">${TRAY.replace(/<section[^>]*data-route="zip".*?<\/section>/s, "")}</li></ol>`;
  exercises.enhanceTrays(window.document as unknown as Document, fakeStorage({ "manual-exercise-route": "zip" }));
  assert.deepEqual(routesShown(), ["sparse"]);
});

test("the tray works with storage that throws", () => {
  window.document.body.innerHTML = `<ol><li class="exercise">${TRAY}</li></ol>`;
  const refusing = {
    getItem: () => {
      throw new Error("no storage");
    },
    setItem: () => {
      throw new Error("no storage");
    },
  };
  exercises.enhanceTrays(window.document as unknown as Document, refusing);
  assert.deepEqual(routesShown(), ["sparse"]);
  doc().querySelector<HTMLButtonElement>('.exercise-local__choice[data-route="clone"]')?.click();
  assert.deepEqual(routesShown(), ["clone"]);
});

test("a file of each Node-only harness gets Run locally with the command of its own harness", () => {
  const harnesses = ["claude-agent-sdk", "copilot-sdk", "cloudflare-agents", "pi"];
  window.document.body.innerHTML = harnesses
    .map((sdk) => `<ol><li class="exercise">${BUTTON(`verify/${sdk}/examples/01-one.ts`, "01-one.ts")}</li></ol>`)
    .join("");
  const found = exercises.exerciseButtonsIn(window.document as unknown as Document);
  assert.equal(found.length, 4);
  for (const entry of found) {
    exercises.showExerciseButton(entry, MANIFEST, () => assert.fail("no bundle, so no panel"));
    assert.equal(entry.button.textContent, "Run locally");
    const group = (window.document as unknown as Document).getElementById(
      entry.button.getAttribute("aria-controls") ?? "",
    );
    assert.ok(group?.querySelector("code")?.textContent?.startsWith(`pnpm --filter ./${entry.harness} exec node`));
  }
});
