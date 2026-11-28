/**
 * Reads one output stream of a command in the container, keeping at most a byte cap of it and draining the rest, so a
 * command that writes without end can't fill the host's memory and never blocks on a full pipe. It is portable.
 */

/** What was kept of one stream: its text, cut on a character boundary, and whether bytes were dropped. */
export interface CappedText {
  readonly text: string;
  readonly truncated: boolean;
}

/** The first `limit` bytes of `stream` as text, backing up over a character the cut split. `null` reads as empty. */
export async function readCapped(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<CappedText> {
  if (stream === null) return { text: "", truncated: false };
  let buffer = new Uint8Array(Math.min(limit, 64 * 1024));
  let size = 0;
  let truncated = false;
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    const room = limit - size;
    if (chunk.length > room) truncated = true;
    const take = chunk.subarray(0, Math.max(0, room));
    if (size + take.length > buffer.length) {
      const grown = new Uint8Array(Math.min(limit, Math.max(buffer.length * 2, size + take.length)));
      grown.set(buffer.subarray(0, size));
      buffer = grown;
    }
    buffer.set(take, size);
    size += take.length;
  }
  const end = truncated ? wholeCharacters(buffer, size) : size;
  return { text: new TextDecoder().decode(buffer.subarray(0, end)), truncated };
}

/** How many of the first `size` bytes end on a character boundary, so a cut character is dropped whole. */
function wholeCharacters(bytes: Uint8Array, size: number): number {
  let lead = size - 1;
  while (lead > 0 && ((bytes[lead] ?? 0) & 0xc0) === 0x80) lead -= 1;
  if (lead < 0) return size;
  const first = bytes[lead] ?? 0;
  const length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
  return lead + length > size ? lead : size;
}
