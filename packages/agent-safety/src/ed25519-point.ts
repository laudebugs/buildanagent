/**
 * Whether 32 bytes encode a point on the Ed25519 curve. Web Crypto imports a public key that encodes none, and that key
 * then verifies nothing, so a damaged key would only show as refused signatures. The key is public, so the arithmetic
 * need not take constant time.
 */

/** The prime of the curve's field, 2^255 - 19. */
const P = 2n ** 255n - 19n;
/** The constant d of the curve's equation, -x² + y² = 1 + d·x²·y² (RFC 8032, section 5.1). */
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const LAST_BYTE = 31;

function powModP(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let square = base % P;
  for (let left = exponent; left > 0n; left >>= 1n) {
    if (left & 1n) result = (result * square) % P;
    square = (square * square) % P;
  }
  return result;
}

/** The y coordinate that a public key holds: its bytes in little-endian order, without the sign bit of x. */
function yOf(publicKey: Uint8Array): bigint {
  let y = 0n;
  for (let index = LAST_BYTE; index >= 0; index--) {
    const byte = publicKey[index] ?? 0;
    y = (y << 8n) | BigInt(index === LAST_BYTE ? byte & 0x7f : byte);
  }
  return y;
}

/**
 * True when `publicKey`, 32 bytes, encodes a point on the curve. As RFC 8032 section 5.1.3 says, a y of p or more is no
 * encoding, even if y - p would be one.
 */
export function isCurvePoint(publicKey: Uint8Array): boolean {
  const y = yOf(publicKey);
  if (y >= P) return false;
  // The equation gives x² = (y² - 1) / (d·y² + 1). That has a root when the numerator times the denominator is 0 or a
  // square, and Euler's criterion gives -1 for anything else.
  const ySquared = (y * y) % P;
  const product = (ySquared - 1n + P) * (D * ySquared + 1n);
  return powModP(product, (P - 1n) / 2n) !== P - 1n;
}
