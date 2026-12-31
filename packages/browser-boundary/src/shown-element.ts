/** `ShownElement`: the element that a question to a person names. */

/**
 * An element as the agent read it, for a question to a person. Known secrets are replaced in it. The page chose its
 * texts, so show them as text and trust none of them.
 */
export interface ShownElement {
  /** What kind of element it is, such as `button`. */
  readonly role: string;
  /** What a person reads on it, such as "Add to cart". */
  readonly name: string;
  /** For a tick box, a radio button or a switch, whether it is ticked: `true`, `false` or `mixed`. */
  readonly state?: string;
}
