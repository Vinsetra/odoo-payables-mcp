// One POST with JSON and a key, kept within a time and a size. Both services this server calls, Odoo and OpenAI, go through here.
const MAX_BYTES = 32 * 1024 * 1024;

type Why = 'late' | 'cancelled' | 'too large' | 'unreachable';
/** No usable answer. fetch's own words are never repeated: they may hold the header with the key. */
export class NoAnswer extends Error {
  readonly why: Why;
  readonly code: string;
  constructor(why: Why, code = '') {
    super(`no answer: ${why}${code ? ` (${code})` : ''}`);
    this.name = 'NoAnswer';
    this.why = why;
    this.code = code;
  }
}

export async function postJson(url: string, headers: Record<string, string>, body: unknown, limitMs: number, cancelled?: AbortSignal): Promise<{ status: number; text: string }> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort('late'), limitMs);
  const cancel = () => stop.abort('cancelled');
  cancelled?.addEventListener('abort', cancel, { once: true });
  if (cancelled?.aborted) cancel();
  try {
    // A redirect is not followed: it would carry the key to an address nobody checked. "manual" and not "error", with which Node 24
    // forgets the time limit once the answer has begun.
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(body), redirect: 'manual', signal: stop.signal });
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body ?? []) {
      size += part.byteLength;
      if (size > MAX_BYTES) throw new NoAnswer('too large');
      parts.push(part);
    }
    return { status: res.status, text: Buffer.concat(parts).toString('utf8') };
  } catch (e) {
    if (e instanceof NoAnswer) throw e;
    if (stop.signal.aborted) throw new NoAnswer(stop.signal.reason as Why);
    throw new NoAnswer('unreachable', (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name);
  } finally {
    clearTimeout(timer);
    cancelled?.removeEventListener('abort', cancel);
  }
}
