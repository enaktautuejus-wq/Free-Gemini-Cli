export interface SseEvent {
  data: string;
}

/** Parse an SSE byte stream into `data:` events. */
export async function* parseSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line.startsWith('data:')) {
          yield { data: line.slice(5).trim() };
        }
      }
    }
    const rest = buffer.trim();
    if (rest.startsWith('data:')) yield { data: rest.slice(5).trim() };
  } finally {
    reader.releaseLock();
  }
}

export function sseChunk(obj: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}
