// The one download of the API for answers and pictures from outside services (Commons, Pixabay):
// only to the addresses a caller allows, redirects followed by hand and checked again, no cookies
// or credentials, an encoded slash refused, the bytes capped while they are read. One set of rules,
// so a fix to them reaches every caller.

/** The most redirects followed for one download. */
const MAX_REDIRECTS = 3;

/** What a service answered that is no picture to use: logged, and the place has no picture. */
export class Unusable extends Error {}

/** An answer that is no success: its status and headers, so a caller can tell a 429 from a failure. */
export class HttpError extends Error {
  readonly status: number;
  readonly headers: Headers;
  constructor(status: number, headers: Headers) {
    super(`HTTP ${status}`);
    this.status = status;
    this.headers = headers;
  }
}

/** An allowed address as the start every address under it has: scheme, host, port and a path ending in "/". */
export const under = (url: string) => {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname.replace(/\/?$/, "/")}`;
  } catch {
    return null;
  }
};

/**
 * The bytes at `start`, at most `maxBytes`. Each address, the first and every redirect, must be
 * under one of the `allowed` addresses (see `under`): else nothing is asked of it. No cookie
 * or credential is ever sent. Throws `Unusable` for an address outside them, too many redirects or
 * too many bytes, `HttpError` for an answer that is no success; any other error is a failing
 * service. `seen` gets the headers of the answer that is read. Shared by every download of the API
 * (Commons, Pixabay).
 */
export async function fetchHeld(
  start: URL,
  allowed: string[],
  headers: Record<string, string>,
  signal: AbortSignal,
  maxBytes: number,
  seen?: (headers: Headers) => void,
): Promise<Buffer> {
  let url = start;
  for (let hop = 0; ; hop++) {
    // An encoded slash or backslash could be read as another path by the host than by this check.
    if (/%2f|%5c/i.test(url.pathname)) throw new Unusable("an address with an encoded slash or backslash");
    if (!allowed.some((start) => url.href.startsWith(start))) throw new Unusable(`an address outside the allowed hosts: ${url.origin}${url.pathname}`);
    const response = await fetch(url, { headers, signal, redirect: "manual", credentials: "omit" });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Unusable("too many redirects");
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new HttpError(response.status, response.headers);
    }
    seen?.(response.headers);
    // Read up to the most allowed, so a huge answer never fills the API's memory.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) {
        await response.body.cancel().catch(() => {});
        throw new Unusable(`more than ${maxBytes} bytes`);
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
}
