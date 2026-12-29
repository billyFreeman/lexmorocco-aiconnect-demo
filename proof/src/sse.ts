/**
 * Minimal Server-Sent Events parser.
 *
 * Robust to the two things that break naive parsers in production:
 * network chunks that split a line (or a multi-byte UTF-8 character)
 * in the middle, and events whose `data:` spans several lines.
 */

export type SseEvent = {
  event?: string;
  data: string;
};

async function* decodeChunks(
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const iterable: AsyncIterable<Uint8Array> =
    body instanceof ReadableStream
      ? (body as unknown as AsyncIterable<Uint8Array>)
      : body;
  for await (const chunk of iterable) {
    // stream:true keeps a split multi-byte character buffered until complete.
    yield decoder.decode(chunk, { stream: true });
  }
  yield decoder.decode();
}

export async function* parseSse(
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>
): AsyncIterable<SseEvent> {
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];

  const flush = (): SseEvent | null => {
    if (dataLines.length === 0 && eventName === undefined) return null;
    const event: SseEvent = { data: dataLines.join('\n') };
    if (eventName !== undefined) event.event = eventName;
    eventName = undefined;
    dataLines = [];
    return event;
  };

  const handleLine = (rawLine: string): SseEvent | null => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') return flush();
    if (line.startsWith(':')) return null; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    return null;
  };

  for await (const text of decodeChunks(body)) {
    buffer += text;
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const event = handleLine(line);
      if (event) yield event;
      newline = buffer.indexOf('\n');
    }
  }
  if (buffer !== '') {
    const event = handleLine(buffer);
    if (event) yield event;
  }
  const last = flush();
  if (last) yield last;
}
