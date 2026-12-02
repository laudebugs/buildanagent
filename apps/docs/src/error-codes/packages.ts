/** The six packages' error-code references: where each source file lives, which union it covers and where its page goes. */

/** One package's error-code reference. */
export interface ErrorPackage {
  /** The folder under `packages/`; the entries live in `packages/<folder>/docs/error-codes.md`. */
  readonly folder: string;
  /** The npm name. */
  readonly name: string;
  /** The short name the page titles use. */
  readonly label: string;
  /** The exported union whose members the entries cover. */
  readonly union: string;
  /** The error class that carries the code. */
  readonly errorClass: string;
  /** The guard that recognises the class, also across two copies of the package. */
  readonly guard: string;
  /** The page's slug under `src/content/docs/`. */
  readonly slug: string;
  /** The slug of the page that the generated page ends with a link to. */
  readonly next: { readonly slug: string; readonly label: string };
}

/** The six packages, in the order the table page lists them. */
export const ERROR_PACKAGES: readonly ErrorPackage[] = [
  {
    folder: "gateway",
    name: "@buildanagent/gateway",
    label: "Gateway",
    union: "GatewayErrorCode",
    errorClass: "GatewayError",
    guard: "isGatewayError()",
    slug: "reference/error-codes/gateway",
    next: { slug: "reference/error-codes/sdk", label: "the SDK error codes" },
  },
  {
    folder: "sdk",
    name: "@buildanagent/sdk",
    label: "SDK",
    union: "SdkErrorCode",
    errorClass: "SdkError",
    guard: "isSdkError()",
    slug: "reference/error-codes/sdk",
    next: { slug: "reference/changelog", label: "the changelog" },
  },
  {
    folder: "agent-safety",
    name: "@buildanagent/agent-safety",
    label: "Agent safety",
    union: "SafetyErrorCode",
    errorClass: "SafetyError",
    guard: "isSafetyError()",
    slug: "reference/error-codes/agent-safety",
    next: { slug: "reference/agent-safety", label: "the agent-safety API reference" },
  },
  {
    folder: "protocol",
    name: "@buildanagent/protocol",
    label: "Protocol",
    union: "ProtocolErrorCode",
    errorClass: "ProtocolError",
    guard: "isProtocolError()",
    slug: "reference/error-codes/protocol",
    next: { slug: "reference/protocol", label: "the protocol API reference" },
  },
  {
    folder: "harness",
    name: "@buildanagent/harness",
    label: "Harness",
    union: "HarnessErrorCode",
    errorClass: "HarnessError",
    guard: "isHarnessError()",
    slug: "reference/error-codes/harness",
    next: { slug: "reference/harness", label: "the harness API reference" },
  },
  {
    folder: "cli",
    name: "@buildanagent/cli",
    label: "CLI",
    union: "CliErrorCode",
    errorClass: "CliError",
    guard: "isCliError()",
    slug: "reference/error-codes/cli",
    next: { slug: "reference/cli", label: "the CLI API reference" },
  },
];

/** The slug of the table page. */
export const TABLE_SLUG = "reference/error-codes";
