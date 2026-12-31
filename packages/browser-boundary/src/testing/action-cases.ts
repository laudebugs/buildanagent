/** Every case for the methods that act on a page, and for what a snapshot says about the elements that they change. */
import type { SnapshotNode } from "../adapter.js";
import {
  CLICKING,
  COUNTRY,
  clickOn,
  DELIVERY,
  ENTERING,
  PAGE_THAT_SHOWS_PASSWORD,
  PASSWORD,
  SCROLLING,
  SHOW,
  TICKED_ROLES,
  valueHeldBy,
} from "./action-steps.js";
import { CLICK_CHECKS } from "./click-cases.js";
import { sharedChecks, usingChecks } from "./refusal-cases.js";
import { SCROLL_CHECKS } from "./scroll-cases.js";
import {
  check,
  isSameElementAs,
  type NamedCheck,
  openAndSnapshot,
  type ShellUnderTest,
  serveAndOpen,
} from "./suite.js";
import { TEXT_CHECKS } from "./text-cases.js";

async function listsChoices(underTest: ShellUnderTest): Promise<void> {
  const { nodes } = await openAndSnapshot(underTest, DELIVERY, "auth");
  const places = [COUNTRY, { role: "option", name: "Norway" }, { role: "option", name: "Sweden" }].map((element) =>
    nodes.findIndex(isSameElementAs(element)),
  );
  const isInOrder = places.every((place, index) => place >= 0 && place > (places[index - 1] ?? -1));
  check(isInOrder, "the choices of a list don't follow it in their order");
}

async function namesTicks(underTest: ShellUnderTest): Promise<void> {
  await serveAndOpen(underTest, DELIVERY, "auth");
  const nodes: readonly Omit<SnapshotNode, "ref">[] = DELIVERY.nodes;
  for (const { role, name, value } of nodes.filter((node) => TICKED_ROLES.includes(node.role))) {
    const shown = await valueHeldBy(underTest, { role, name });
    check(shown === value, `the value of the ${role} "${name}" is "${shown}", not "${value}"`);
  }
}

async function keepsPasswordMarked(underTest: ShellUnderTest): Promise<void> {
  await clickOn(underTest, PAGE_THAT_SHOWS_PASSWORD, SHOW);
  const { nodes } = await underTest.shell.snapshotAccessibility({ partition: "auth" });
  const isMarked = nodes.find(isSameElementAs(PASSWORD))?.isPassword === true;
  check(isMarked, 'a password field lost its mark after a click on "Show password"');
}

export const ACTION_CHECKS: readonly NamedCheck[] = [
  ["snapshotAccessibility() lists the choices of a list after it", listsChoices],
  ["snapshotAccessibility() says whether a box or a radio button is ticked", namesTicks],
  ["snapshotAccessibility() keeps a password field marked once its text is shown", keepsPasswordMarked],
  ...[CLICKING, ENTERING, SCROLLING].flatMap(sharedChecks),
  ...[CLICKING, ENTERING].flatMap(usingChecks),
  ...CLICK_CHECKS,
  ...TEXT_CHECKS,
  ...SCROLL_CHECKS,
];
