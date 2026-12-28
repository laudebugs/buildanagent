/**
 * The hosts of a call's addresses, kept by their labels from the last to the first. Whether a host pattern covers any of
 * them then takes the same time for one address as for thousands.
 */
import type { HostPattern } from "@buildanagent/agent-safety";

interface Label {
  readonly below: Map<string, Label>;
  /** The kinds of scheme of the addresses on this very host, and of those on it or on a host below it. */
  readonly schemesHere: Set<string>;
  readonly schemesAtOrBelow: Set<string>;
}

const newLabel = (): Label => ({ below: new Map(), schemesHere: new Set(), schemesAtOrBelow: new Set() });
const labelsOf = (host: string): string[] => host.split(".").reverse();

export class CallHosts {
  readonly #root = newLabel();

  add(host: string, scheme: string): void {
    let label = this.#root;
    for (const text of labelsOf(host)) {
      let next = label.below.get(text);
      if (next === undefined) {
        next = newLabel();
        label.below.set(text, next);
      }
      next.schemesAtOrBelow.add(scheme);
      label = next;
    }
    label.schemesHere.add(scheme);
  }

  /** Whether the pattern covers the host of any address, on any port. With a scheme, only addresses of that kind count. */
  hasAny({ host, withSubdomains }: Pick<HostPattern, "host" | "withSubdomains">, scheme?: string): boolean {
    let label: Label | undefined = this.#root;
    for (const text of labelsOf(host)) label = label?.below.get(text);
    const schemes = withSubdomains ? label?.schemesAtOrBelow : label?.schemesHere;
    return schemes !== undefined && (scheme === undefined ? schemes.size > 0 : schemes.has(scheme));
  }
}
