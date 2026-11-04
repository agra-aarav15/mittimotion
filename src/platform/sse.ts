/**
 * Server-Sent Events parsing shared by the web bridge (native fetch streams) and the
 * Electron bridge (IPC chunks forwarded from the main process). Pure; no DOM globals.
 */
import type { SseEvent } from './extras';

export interface SseParser {
  /** Feed a decoded text chunk; returns any fully-formed events it completed. */
  push(chunk: string): SseEvent[];
  /** Flush a trailing event (servers that omit the final blank line). */
  flush(): SseEvent[];
}

export function createSseParser(): SseParser {
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];
  let hasData = false;

  function dispatch(out: SseEvent[]): void {
    if (hasData || eventName !== undefined) {
      const evt: SseEvent = { data: dataLines.join('\n') };
      if (eventName !== undefined) evt.event = eventName;
      out.push(evt);
    }
    eventName = undefined;
    dataLines = [];
    hasData = false;
  }

  function handleLine(line: string, out: SseEvent[]): void {
    if (line === '') {
      dispatch(out);
      return;
    }
    if (line.startsWith(':')) return; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') {
      eventName = value;
    } else if (field === 'data') {
      dataLines.push(value);
      hasData = true;
    }
    // id/retry are not needed for AI chat streaming.
  }

  function drain(final: boolean, out: SseEvent[]): void {
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      let line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      handleLine(line, out);
      nl = buffer.indexOf('\n');
    }
    if (final && buffer.length > 0) {
      handleLine(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer, out);
      buffer = '';
    }
  }

  return {
    push(chunk: string): SseEvent[] {
      buffer += chunk;
      const out: SseEvent[] = [];
      drain(false, out);
      return out;
    },
    flush(): SseEvent[] {
      const out: SseEvent[] = [];
      drain(true, out);
      if (hasData || eventName !== undefined) dispatch(out);
      return out;
    },
  };
}

/** Parses a fetch Response body (webview/electron renderer) into SSE events. */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array> | null,
): AsyncGenerator<SseEvent, void, undefined> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const evt of parser.push(decoder.decode(value, { stream: true }))) yield evt;
    }
    for (const evt of parser.push(decoder.decode())) yield evt;
    for (const evt of parser.flush()) yield evt;
  } finally {
    reader.releaseLock();
  }
}
