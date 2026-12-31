// The mistakes of the second shell, each with the cases of the conformance suite that must catch it.
import { casesOf, inPublic, namesInEachProfile, USING_METHODS } from "./broken-shells.js";
import type { Mistake } from "./own-shell.js";

/** What a page can change after a snapshot, as the cases for a click name it. */
const LATE_CHANGES = [
  "once the element has got another name",
  "once the element has got another role",
  "once an obstacle has come that stops it",
];
const LATE_CHANGES_OF_USE = ["once the element is disabled", "once the element is covered"];
const LATE_CHANGES_OF_FIELD = ["once the field is a password field", "once the field can only be read"];

const lateChangeCases = [
  ...LATE_CHANGES.flatMap((change) => casesOf(`does nothing ${change}`)),
  ...LATE_CHANGES_OF_USE.flatMap((change) => casesOf(`does nothing ${change}`, USING_METHODS)),
  ...LATE_CHANGES_OF_FIELD.map((change) => `enterText() does nothing ${change}`),
];
const enterCases = [...LATE_CHANGES, ...LATE_CHANGES_OF_USE, ...LATE_CHANGES_OF_FIELD].map(
  (change) => `enterText() doesn't press Enter ${change}`,
);
/** All but a file picker, which a browser opens only shortly after a click or a key. */
const LATE_EFFECTS = ["download", "dialog", "other_app", "new_window"];
const ALL_EFFECTS = [...LATE_EFFECTS, "file_picker"];
const stoppedByClick = ALL_EFFECTS.map((e) => `clickElement() stops the effect ${e} and says so`);
const stoppedByEnter = ALL_EFFECTS.map((e) => `enterText() stops the effect ${e} of Enter and says so`);
const DOWNLOAD_IN_FRAME = "clickElement() stops a download that a frame sets off and says so";
const WINDOW_OF_FRAME = "clickElement() opens the new window of a frame in the same window";
const LINK_CASES = [
  "clickElement() reports the page that it opened before it resolves",
  "clickElement() opens a new window's page in the same window",
  WINDOW_OF_FRAME,
];
const ENTER_OPENS = "enterText() presses Enter and reports the page that opens";

/** A page ticks one of these boxes after the agent has read it. */
const tickedMeanwhile = (...boxes: readonly string[]) =>
  boxes.map((box) => `clickElement() does nothing to ${box} that the page has ticked meanwhile`);
const HIDDEN = ["a hidden tick box", "a hidden radio button"];
const hiddenBoxCases = (reason: string) =>
  HIDDEN.flatMap((box) => namesInEachProfile(`clickElement() does nothing to ${box} ${reason}`));
const ALL_BOXES = ["a tick box", "a half ticked box", "a radio button", "a switch", ...HIDDEN];
const TICKED_DURING_CALL = namesInEachProfile("clickElement() clears no box that the page ticks during the call");

const REDIRECT_TO_FAILED = [
  "navigate() ends on the address that failed after a redirect",
  "clickElement() ends on the address that failed after a redirect",
];
const AFTER_FAILED_NAVIGATION = "snapshotAccessibility() shows only that a page failed to load, after navigate()";
const AFTER_FAILED_CLICK =
  "clickElement() leaves nothing of the page before when the page that it opened failed to load";
const AFTER_FAILED_ENTER =
  "enterText() leaves nothing of the page before when the page that Enter opened failed to load";
const failedLoadCases = [
  ...[AFTER_FAILED_NAVIGATION, AFTER_FAILED_CLICK, AFTER_FAILED_ENTER].flatMap(namesInEachProfile),
  "snapshotAccessibility() shows only that a page failed to load, after setDrawerState()",
];

/** Each mistake of the second shell, with the cases that must catch it. */
export const MISTAKES: Readonly<Record<Mistake, readonly string[]>> = {
  comparesHostOnly: ["blindInsertText() types nothing on the same host over http"],
  ignoresPort: ["blindInsertText() types nothing on another port of the host"],
  comparesEndOfHost: ["blindInsertText() types nothing on a host that ends like the right one"],
  allowsSubdomains: ["blindInsertText() types nothing on a subdomain"],
  trustsRequestedAddress: ["blindInsertText() types nothing after a redirect to another site"],
  ignoresDrawerAddress: ["blindInsertText() types nothing after the drawer has moved to another site"],
  ignoresOwnMoves: ["blindInsertText() types nothing after the page has moved by itself"],
  comparesLastProfile: ["blindInsertText() types nothing when only the public profile shows the site"],
  acceptsHttp: [
    "blindInsertText() types nothing on an http page, even for its own site",
    "clickElement() does nothing on an http page in the signed-in profile",
    "enterText() does nothing on an http page in the signed-in profile",
    "scrollPage() does nothing on an http page in the signed-in profile",
    "scrollPage() scrolls no page of another site",
  ],
  acceptsAnySiteText: ["blindInsertText() types nothing for a site that isn't an origin"],
  actsAfterPause: [
    "blindInsertText() types nothing into another site when the page moves during the call",
    "blindInsertText() types nothing into another site when a frame moves during the call",
    "clickElement() does nothing on another site when the page moves during the call",
    "clickElement() does nothing on another site when a frame moves during the call",
    "enterText() does nothing on another site when the page moves during the call",
    "enterText() does nothing on another site when a frame moves during the call",
    "scrollPage() does nothing on another site when the page moves during the call",
    ...inPublic(casesOf("does nothing on another site when the page moves during the call")),
    ...TICKED_DURING_CALL,
  ],
  typesAfterRefusal: ["blindInsertText() types nothing when the page's site has changed"],
  namesNoFrames: [
    "snapshotAccessibility() names the sites of the frames that an element is in",
    "snapshotAccessibility() names a frame without a site as null",
  ],
  trustsFrameAddress: [
    "snapshotAccessibility() names a frame without a site as null",
    "blindInsertText() types nothing into a frame that has no site",
    "blindUploadApprovedFile() uploads nothing into a frame that has no site",
  ],
  trustsPageAddress: [
    "snapshotAccessibility() says that a page has no site",
    "blindInsertText() types nothing into a page that has no site",
    "blindUploadApprovedFile() uploads nothing into a page that has no site",
    "clickElement() does nothing on a page without a site",
    "enterText() does nothing on a page without a site",
    "scrollPage() does nothing on a page without a site",
  ],
  ignoresFrameOrder: [
    "blindInsertText() types nothing into the site's frame when the frames around it are in another order",
    "blindUploadApprovedFile() uploads nothing into the site's frame when the frames around it are in another order",
  ],
  comparesOnlyPage: [
    "blindInsertText() types nothing into another site's frame on the site's own page",
    "blindUploadApprovedFile() uploads nothing into another site's frame on the site's own page",
  ],
  comparesOnlyOwnFrame: [
    "blindInsertText() types nothing into the site's frame on another page than expected",
    "blindInsertText() types nothing into the page itself when meant for a frame",
  ],
  skipsFramesBetween: ["blindInsertText() types nothing into the site's frame inside another frame than expected"],
  acceptsHttpAround: ["blindInsertText() types nothing into a frame on an http page"],
  acceptsNoSite: [
    "blindInsertText() types nothing into a frame that has no site",
    "clickElement() does nothing in a frame without a site",
    "enterText() does nothing in a frame without a site",
    "scrollPage() does nothing in a frame without a site",
  ],
  takesPublicRef: [
    "blindInsertText() types nothing for a ref from the public profile",
    "blindUploadApprovedFile() uploads nothing for a ref from the public profile",
    "clickElement() does nothing for a ref from the public profile",
    "enterText() does nothing for a ref from the public profile",
    "scrollPage() does nothing for a ref from the public profile",
  ],
  takesOldRef: [
    "blindInsertText() types nothing for a ref from before the page loaded again",
    "clickElement() does nothing for a ref from before the page loaded again",
    "enterText() does nothing for a ref from before the page loaded again",
    "scrollPage() does nothing for a ref from before the page loaded again",
    ...inPublic(casesOf("does nothing for a ref from before the page loaded again")),
  ],
  takesRefFromBeforeDrawer: [
    "blindInsertText() types nothing for a ref from before the drawer loaded the page again",
    "blindUploadApprovedFile() uploads nothing for a ref from before the drawer loaded the page again",
  ],
  countsRefs: [
    "blindInsertText() types nothing for a ref from the public profile",
    "blindInsertText() types nothing for a ref from before the page loaded again",
  ],
  renewsRefs: ["blindInsertText() accepts a ref after another snapshot"],
  typesIntoAnyField: [
    "blindInsertText() types nothing into an element of another kind",
    "blindUploadApprovedFile() uploads nothing into an element of another kind",
  ],
  uploadsIntoAnyButton: ["blindUploadApprovedFile() uploads nothing into a button that isn't a file field"],
  leaksInPublic: ["blindInsertText() keeps the text out of its rejection for the public profile"],
  keepsCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  leavesCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  namesCutText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  namesLengthOfText: ["blindInsertText() leaves nothing of a text that the page cuts"],
  leaksInMap: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  leaksInSet: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  leaksInSymbol: ["blindInsertText() keeps the text out of its rejection for a wrong element"],
  sharesCookies: ["navigate() keeps a sign-in out of the public profile"],
  reportsRequestedAddress: ["onVerifiedOriginChanged() reports the address a redirect ends on"],
  dropsPort: ["onVerifiedOriginChanged() reports the address, the host, https and the profile"],
  keepsOneListener: ["onVerifiedOriginChanged() calls every listener, in the order of the changes"],
  reportsLate: [
    "navigate() reports its page before it resolves",
    "setDrawerState() reports its page before it resolves",
    ...[...LINK_CASES, ENTER_OPENS].flatMap(namesInEachProfile),
  ],
  reportsOnlyChanges: ["onVerifiedOriginChanged() reports a page that loads again"],
  reportsAfterStop: ["navigate() stops a page that never loads", "setDrawerState() stops a page that never loads"],
  reversesElements: ["snapshotAccessibility() lists the elements in the page's order"],
  emptiesCutSnapshot: ["snapshotAccessibility() cuts a long page and says so"],
  alwaysSaysCut: ["snapshotAccessibility() says that a page within the limit is whole"],
  namesOnlyLateObstacle: [
    "snapshotAccessibility() names an obstacle that was there from the start",
    "snapshotAccessibility() names every obstacle of a page",
    "snapshotAccessibility() names every obstacle when asked for no elements",
    "snapshotAccessibility() names an obstacle that appears beside another",
  ],
  namesOneObstacle: [
    "navigate() names every obstacle of a page",
    "snapshotAccessibility() names every obstacle of a page",
    "snapshotAccessibility() names every obstacle when asked for no elements",
    "snapshotAccessibility() names an obstacle that appears beside another",
  ],
  namesOneObstacleOfKind: [
    "navigate() names every obstacle of a page",
    "snapshotAccessibility() names every obstacle of a page",
  ],
  hidesPublicObstacle: ["navigate() names an obstacle in the public profile"],
  repeatsValueInName: ["snapshotAccessibility() puts what a field holds only into its value"],
  sharesOneHandoff: ["setHandoffState() shows the site and the obstacle of each profile"],
  hidesStepOfHandoff: ["setHandoffState() shows the site and the obstacle of each profile"],
  keepsEndedHandoff: ["setHandoffState() ends the handoff once no obstacle is named"],
  keepsFirstHandoff: ["setHandoffState() replaces the handoff that a profile had"],
  endsHandoffsFirst: ["setHandoffState() applies calls that overlap in their order"],
  showsHandoffsFirst: ["setHandoffState() applies calls that overlap in their order"],
  endsBothHandoffs: ["setHandoffState() ends the handoff of one profile and leaves the other's"],
  repeatsValueOfOtherFields: ["snapshotAccessibility() puts what a field holds only into its value"],
  jumpsToFragment: ["navigate() loads the same page anew when only the fragment differs"],
  jumpsToFragmentAsLoad: ["navigate() loads the same page anew when only the fragment differs"],
  keepsTextOnReload: ["navigate() leaves nothing typed when it opens the same address again"],
  keepsTextOnDrawerReload: ["setDrawerState() leaves nothing typed when it opens the same address again"],
  reportsBackAsLoad: ["onVerifiedOriginChanged() tells a page that is brought back from one that loads anew"],
  reportsBackAsNewAddress: ["onVerifiedOriginChanged() tells a page that is brought back from one that loads anew"],
  reloadsForHandoff: ["setHandoffState() leaves the page as it is"],
  closesPageWithDrawer: ["setDrawerState() keeps the page when it names no address"],
  readsSignalOnlyFirst: [
    "navigate() stops a page that never loads",
    "setDrawerState() stops a page that never loads",
    "snapshotAccessibility() stops when its signal aborts",
    "blindInsertText() stops when its signal aborts",
    "blindUploadApprovedFile() stops when its signal aborts",
    "openExternal() stops when its signal aborts",
    "readSessionReadySignal() stops when its signal aborts",
    "setHandoffState() stops when its signal aborts",
    ...casesOf("stops when its signal aborts").flatMap(namesInEachProfile),
    ...namesInEachProfile("enterText() stops with Enter when its signal aborts"),
    ...namesInEachProfile("scrollPage() stops a scroll by a window when its signal aborts"),
    ...casesOf("opens nothing more once it has rejected", USING_METHODS).flatMap(namesInEachProfile),
    "clickElement() waits for the page that it opened",
  ],
  ignoresSignal: [
    "setHandoffState() shows nothing once its signal has aborted",
    "snapshotAccessibility() rejects once its signal has aborted",
    "readSessionReadySignal() rejects once its signal has aborted",
    "clickElement() does nothing once its signal has aborted",
    "enterText() does nothing once its signal has aborted",
    "scrollPage() does nothing once its signal has aborted",
    ...inPublic(casesOf("does nothing once its signal has aborted")),
    ...namesInEachProfile("scrollPage() doesn't scroll by a window once its signal has aborted"),
  ],
  usesAnyElement: [
    "clickElement() does nothing to a disabled element",
    "clickElement() does nothing to a covered element",
    "enterText() does nothing to a disabled element",
    "enterText() does nothing to a covered element",
    "enterText() puts nothing into a password field",
    "enterText() puts nothing into an element that takes no text",
    ...inPublic(casesOf("does nothing to a disabled element", USING_METHODS)),
    ...inPublic(casesOf("does nothing to a covered element", USING_METHODS)),
    ...hiddenBoxCases("whose label is covered"),
    ...hiddenBoxCases("that is disabled"),
  ],
  ignoresTick: tickedMeanwhile(...ALL_BOXES).flatMap(namesInEachProfile),
  comparesTickOfLoad: [
    ...tickedMeanwhile(...ALL_BOXES).flatMap(namesInEachProfile),
    "clickElement() clears a box that the page had ticked before the agent read it",
  ],
  ignoresTickOfHiddenBox: tickedMeanwhile(...HIDDEN).flatMap(namesInEachProfile),
  refusesHiddenBoxes: [
    "clickElement() ticks a hidden box through its own label",
    "clickElement() chooses a hidden radio button through its own label",
  ],
  clicksHiddenBoxes: [
    ...hiddenBoxCases("whose own label is hidden too"),
    ...hiddenBoxCases("beside a label that belongs to another box"),
  ],
  findsLabelsByText: hiddenBoxCases("beside a label that belongs to another box"),
  refusesTransparentBoxes: [
    "clickElement() ticks a transparent box that gets the click itself",
    "clickElement() chooses a transparent radio button that gets the click itself",
  ],
  choosesFromFirstList: ["clickElement() chooses only from the list of the choice"],
  letsPublicEffectsOut: inPublic([...stoppedByClick, ...stoppedByEnter, DOWNLOAD_IN_FRAME]),
  opensPublicLinksInAuth: inPublic([...LINK_CASES, ENTER_OPENS]),
  pressesPublicEnterUnchecked: inPublic(enterCases),
  letsEffectsOfEnterOut: stoppedByEnter.filter((name) => !name.includes("dialog")).flatMap(namesInEachProfile),
  letsFilePickerOfEnterOut: namesInEachProfile("enterText() stops the effect file_picker of Enter and says so"),
  letsEffectsOfFramesOut: namesInEachProfile(DOWNLOAD_IN_FRAME),
  opensWindowsOfFramesOutside: namesInEachProfile(WINDOW_OF_FRAME),
  finishesLoadAfterStop: casesOf("opens nothing more once it has rejected", USING_METHODS).flatMap(namesInEachProfile),
  clicksOnlyInView: ["clickElement() reaches an element that is out of view"],
  scrollsOnlyToUsable: ["scrollPage() goes to a disabled element too", "scrollPage() goes to a covered element too"],
  opensWindowOutside: ["clickElement() opens a new window's page in the same window", WINDOW_OF_FRAME].flatMap(
    namesInEachProfile,
  ),
  leavesLoadRunning: [
    ...[...LINK_CASES, ENTER_OPENS].flatMap(namesInEachProfile),
    "clickElement() waits for the page that it opened",
    ...casesOf("opens nothing more once it has rejected", USING_METHODS).flatMap(namesInEachProfile),
  ],
  confirmsDialogs: [
    "clickElement() stops the effect dialog and says so",
    "enterText() stops the effect dialog of Enter and says so",
  ].flatMap(namesInEachProfile),
  comparesWithSnapshot: [
    ...[...lateChangeCases, ...tickedMeanwhile(...ALL_BOXES), ...enterCases].flatMap(namesInEachProfile),
  ],
  comparesOnlyFirstObstacle: casesOf("does nothing at an obstacle that stops it, beside one that doesn't").flatMap(
    namesInEachProfile,
  ),
  deniesItsAction: [
    "clickElement() clears no box that the page ticks during the call",
    ...casesOf("does nothing on another site when the page moves during the call", USING_METHODS),
    ...casesOf("does nothing on another site when a frame moves during the call", USING_METHODS),
    ...casesOf("says what happened to an element that gets another name during the call", USING_METHODS),
  ].flatMap(namesInEachProfile),
  trustsPublicPages: inPublic([
    ...casesOf("does nothing when the element has another name now"),
    ...casesOf("does nothing when the element has another role now"),
    ...casesOf("does nothing for an element whose name only starts like the expected one"),
    ...casesOf("does nothing when the page has another site now"),
    ...casesOf("does nothing on another port of the site"),
    ...casesOf("does nothing in another site's frame on the site's own page"),
    ...casesOf("does nothing in the site's frame inside another frame than expected"),
    ...casesOf("does nothing in a frame without a site"),
    ...casesOf("does nothing on a page without a site"),
    ...casesOf("does nothing at an obstacle that stops it"),
    ...casesOf("does nothing at an obstacle that came after the load"),
    ...tickedMeanwhile(...ALL_BOXES),
  ]),
  pressesEnterUnchecked: enterCases.flatMap(namesInEachProfile),
  pressesEnterForChangedText: ["cut", "rewritten"].flatMap((change) =>
    namesInEachProfile(`enterText() doesn't press Enter when the page has ${change} the text`),
  ),
  pressesEnterAtFocus: ["enterText() presses Enter only in its own field"],
  letsEffectsOut: [...stoppedByClick, ...stoppedByEnter, DOWNLOAD_IN_FRAME].flatMap(namesInEachProfile),
  stopsEffectsOnlyDuringCall: LATE_EFFECTS.map(
    (effect) => `clickElement() stops the effect ${effect} also when it comes later`,
  ).flatMap(namesInEachProfile),
  rejectsAfterFailedLoad: [
    "clickElement() says when the page that it opened failed to load",
    "enterText() says when the page that Enter opened failed to load",
  ],
  keepsPageAfterFailedLoad: failedLoadCases,
  showsErrorPageOfBrowser: failedLoadCases,
  hidesFailedLoadInSnapshot: failedLoadCases,
  leavesFailedLoadUnreported: failedLoadCases,
  resolvesAfterFailedNavigation: namesInEachProfile(AFTER_FAILED_NAVIGATION),
  resolvesAfterFailedDrawerLoad: [
    "snapshotAccessibility() shows only that a page failed to load, after setDrawerState()",
  ],
  keepsObstacleAfterFailedLoad: failedLoadCases,
  keepsPublicPageAfterFailedLoad: inPublic([AFTER_FAILED_NAVIGATION, AFTER_FAILED_CLICK, AFTER_FAILED_ENTER]),
  namesRequestedAddressOfFailedLoad: REDIRECT_TO_FAILED,
  claimsWholeTextBeforeEnter: namesInEachProfile("enterText() doesn't press Enter when the page has cut the text"),
  saysLaterPagesFailed: namesInEachProfile("snapshotAccessibility() shows a page that loads after one that failed"),
  hidesFailedLoad: [
    "clickElement() says when the page that it opened failed to load",
    "enterText() says when the page that Enter opened failed to load",
  ],
  typesIntoShownPassword: ["enterText() puts nothing into a password field whose text is shown"],
  choosesFromDisabledList: ["clickElement() chooses nothing from a disabled list"],
  refusesNumberFields: ["enterText() types into a number field"],
  unmarksShownPassword: ["snapshotAccessibility() keeps a password field marked once its text is shown"],
};
