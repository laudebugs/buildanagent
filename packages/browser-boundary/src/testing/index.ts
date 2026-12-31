/** A fake browser shell for tests, and the suite that every shell must pass. */
export {
  runShellConformance,
  type ShellCase,
  type ShellConformanceReport,
  type ShellFactory,
  shellConformanceCases,
} from "./conformance.js";
export {
  type FakeEffect,
  type FakeFrame,
  type FakePage,
  type FakePageChange,
  type FakeShell,
  type FakeShellOptions,
  fakeShell,
} from "./fake-shell.js";
export { memorySecretStore } from "./memory-secret-store.js";
/** The cases that every `SecretStore` must pass. */
export {
  type SecretStoreCase,
  type SecretStoreFactory,
  secretStoreConformanceCases,
} from "./secret-store-conformance.js";
export type { ShellUnderTest } from "./suite.js";
