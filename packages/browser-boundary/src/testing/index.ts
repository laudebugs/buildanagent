/** A fake browser shell for tests, and the suite that every shell must pass. */
export {
  runShellConformance,
  type ShellCase,
  type ShellConformanceReport,
  type ShellFactory,
  type ShellUnderTest,
  shellConformanceCases,
} from "./conformance.js";
export { type FakeFrame, type FakePage, type FakeShell, type FakeShellOptions, fakeShell } from "./fake-shell.js";
export { memorySecretStore } from "./memory-secret-store.js";
