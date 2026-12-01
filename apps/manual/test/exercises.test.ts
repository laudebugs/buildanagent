import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, test } from "vitest";
import { loadBook } from "../src/book/load.js";
import { bundleProblem } from "../src/markdown/rehype-exercises.js";
import { edit, fixtureInputs, mutatedFixture, removeFixture, renderLikeAstro } from "./book-fixture.js";

// The exercises of a chapter as the build renders them: the hidden button after each example path that exists, the
// step labels, and the failures the plugin keeps. The fixture book has one harness, verify/demo-sdk, which the
// playground does not bundle, so the "no listing shows it" rule is tested on its own function, bundleProblem, below.

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) removeFixture(dir);
});

/** Renders the second chapter with `exercises` as the Markdown of its Exercises list. */
async function render(exercises: string): Promise<string> {
  const dir = mutatedFixture((copy) =>
    edit(copy, "chapters/second.md", (text) => text.replace("- Print something else.", exercises)),
  );
  dirs.push(dir);
  return renderLikeAstro(loadBook(fixtureInputs(dir)), "second");
}

const FILE = "verify/demo-sdk/examples/01-hello.ts";
const buttons = (html: string) => [...html.matchAll(/<button[^>]*class="exercise-run"[^>]*>/g)].map((m) => m[0]);

describe("the button", () => {
  test("follows the first mention of an example that exists, hidden until the page script shows it", async () => {
    const html = await render(
      `1. **Print it twice.** In \`${FILE}\`, print the greeting twice, then run \`${FILE}\` again.`,
    );
    const found = buttons(html);
    assert.equal(found.length, 1);
    assert.match(found[0] ?? "", /hidden/);
    assert.match(found[0] ?? "", new RegExp(`data-exercise-file="${FILE}"`));
    assert.match(found[0] ?? "", /data-exercise-harness="verify\/demo-sdk"/);
    assert.match(found[0] ?? "", /data-exercise-name="01-hello\.ts"/);
    assert.match(html, new RegExp(`<code>${FILE}</code><button`));
  });

  test("follows a reference to a listing of a file, and keeps the link", async () => {
    const html = await render(`1. **Look.** Read [[lst:greet]], then change it.`);
    assert.match(
      html,
      /<a href="\/second\/#lst-greet" class="xref">Listing [\d.]+<\/a><button[^>]*class="exercise-run"/,
    );
    assert.match(buttons(html)[0] ?? "", new RegExp(`data-exercise-file="${FILE}"`));
  });

  test("follows a listing's link once per exercise, however often the exercise cites it", async () => {
    const html = await render("1. **Look.** Read [[lst:greet]], then read [[lst:greet]] again.");
    assert.equal(buttons(html).length, 1);
  });

  test("gets no button for a listing of a helper under examples/lib, which is not an example to run", async () => {
    const dir = mutatedFixture((copy) => {
      mkdirSync(join(copy, "verify/demo-sdk/examples/lib"), { recursive: true });
      writeFileSync(
        join(copy, "verify/demo-sdk/examples/lib/rates.ts"),
        "// #region rates\nexport const RATE = 1;\n// #endregion\n",
      );
      edit(copy, "chapters/second.md", (text) =>
        text
          .replace(
            "## Exercises",
            '::listing[The rates]{#rates file="verify/demo-sdk/examples/lib/rates.ts" region="rates"}\n\n## Exercises',
          )
          .replace("- Print something else.", "1. **Look.** Read [[lst:rates]], then read [[lst:greet]]."),
      );
    });
    dirs.push(dir);
    const html = await renderLikeAstro(loadBook(fixtureInputs(dir)), "second");
    assert.equal(buttons(html).length, 1);
    assert.match(buttons(html)[0] ?? "", new RegExp(`data-exercise-file="${FILE}"`));
  });

  test("gets no button for a path that exists nowhere, for a path in a code block or for other code", async () => {
    const html = await render(
      [
        "1. **Make a scratch file.** Create `verify/demo-sdk/examples/zz-scratch.ts` and print a greeting.",
        "",
        "   ```sh",
        `   cat ${FILE}`,
        "   ```",
      ].join("\n"),
    );
    assert.deepEqual(buttons(html), []);
  });

  test("gets none in a paper exercise", async () => {
    const html = await render("1. **Redesign on paper.** Name three tools and say which are read-only.");
    assert.deepEqual(buttons(html), []);
  });
});

describe("the steps", () => {
  const steps = `1. **Change the greeting.**

   In \`${FILE}\`, print a different greeting.

   :step[Predict] Decide what the run prints.

   :step[Run] Press Run and read the output.`;

  test("mark each labelled paragraph and the title", async () => {
    const html = await render(steps);
    assert.equal([...html.matchAll(/<p class="exercise-step">/g)].length, 2);
    assert.match(html, /<span class="exercise-step__label">Predict<\/span> Decide what the run prints\./);
    assert.match(html, /<p class="exercise-title"><strong>Change the greeting\.<\/strong><\/p>/);
    assert.match(html, /<li class="exercise">/);
  });

  test("fail a step that runs past 60 words", async () => {
    const long = Array.from({ length: 61 }, () => "word").join(" ");
    await assert.rejects(render(`${steps}\n\n   :step[Answer] ${long}`), /runs to 61 words/);
  });

  test("count words that sit in separate elements of a step, such as a glossary link and its card", async () => {
    const nested = Array.from({ length: 31 }, () => "**a*b***").join(" ");
    await assert.rejects(render(`${steps}\n\n   :step[Answer] ${nested}`), /runs to 62 words/);
  });

  test("allow a step of 60 words", async () => {
    const sixty = Array.from({ length: 60 }, () => "word").join(" ");
    await render(`${steps}\n\n   :step[Answer] ${sixty}`);
  });

  test("leave an exercise with no labelled step alone, however long its paragraphs", async () => {
    const long = Array.from({ length: 90 }, () => "word").join(" ");
    await render(`1. **Title.** ${long}\n\n   ${long}`);
  });

  test("fail a label outside an exercise's paragraph start", async () => {
    await assert.rejects(render("1. **Title.** Text :step[Run] in the middle."), /start of a paragraph of an exercise/);
  });

  test("fail a label that is not a word", async () => {
    await assert.rejects(render("1. **Title.**\n\n   :step[predict it] text."), /one or two words/);
  });
});

describe("the tray", () => {
  test("lists the routes one under another under an exercise that names a file, with no script needed", async () => {
    const html = await render(`1. **Print it.** In \`${FILE}\`, print the greeting.`);
    assert.match(html, /<details class="exercise-local"><summary>Run this exercise on your machine<\/summary>/);
    for (const route of ["clone", "sparse", "zip"]) assert.match(html, new RegExp(`data-route="${route}"`));
    assert.match(
      html,
      /pnpm --filter \.\/verify\/demo-sdk exec node scripts\/run-examples\.mjs examples --only 01-hello/,
    );
    assert.match(html, /href="\/starters\/buildanagent-demo-sdk\.zip" download/);
  });

  test("is absent from a paper exercise and from a file that exists nowhere", async () => {
    const html = await render(
      "1. **Paper.** Name three tools.\n2. **Scratch.** Create `verify/demo-sdk/examples/zz-scratch.ts`.",
    );
    assert.doesNotMatch(html, /exercise-local/);
  });

  test("is one per exercise, and is not copied into the steps", async () => {
    const html = await render(`1. **Twice.** Open \`${FILE}\` and again \`${FILE}\`.`);
    assert.equal([...html.matchAll(/<details class="exercise-local">/g)].length, 1);
  });
});

describe("the bundle rule", () => {
  const harnesses = new Map([["verify/vercel-ai-sdk", {}]]);
  const replayOnly = new Map([["verify/vercel-ai-sdk/examples/13-replay.ts", "why"]]);
  const found = (name: string) => ({ path: `verify/vercel-ai-sdk/examples/${name}`, harness: "verify/vercel-ai-sdk" });
  const listed = new Set(["verify/vercel-ai-sdk/examples/01-listed.ts"]);

  test("fails a bundled harness's example that no listing shows", () => {
    assert.match(
      bundleProblem(found("02-unlisted.ts"), listed, harnesses, replayOnly) ?? "",
      /02-unlisted\.ts, which the playground can run but no listing shows/,
    );
  });

  test("passes a listed example, a replay-only example and a harness the playground does not bundle", () => {
    assert.equal(bundleProblem(found("01-listed.ts"), listed, harnesses, replayOnly), undefined);
    assert.equal(bundleProblem(found("13-replay.ts"), listed, harnesses, replayOnly), undefined);
    const node = { path: "verify/pi/examples/02-x.ts", harness: "verify/pi" };
    assert.equal(bundleProblem(node, listed, harnesses, replayOnly), undefined);
  });
});
