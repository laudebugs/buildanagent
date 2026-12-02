// Pages that moved: each key is an old path and each value its new one, as Astro's `redirects` option takes them. A key
// is lower-case and ends in a slash, like the page's address (`/start/old/`), because that is the path the build writes.
//
// test/published-paths.test.ts fails when a path in test/published-paths.txt stops being built and has no entry here.
// The guard is our own design; neither Astro nor Starlight checks that a moved page keeps its old address. Deleting a
// line of the list would hide a missing page, so a reviewer must read any deletion in a diff of that file. The list
// leaves out TypeDoc's member pages (see isApiMemberPage in test/site-paths.ts), which the todo records as an owner
// decision. It also leaves out the changelog's later pages (see isLaterChangelogPage there). Each release can add one,
// so no list could name them ahead of time, and a page that a shrinking changelog drops would get no redirect.
export const REDIRECTS: Readonly<Record<string, string>> = {};
