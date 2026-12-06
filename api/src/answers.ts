/** What a route of a trip (its stays, its POIs) answers: the status, and the body when there is one. */
export type Answer = { status: number; body?: unknown };

export const notFound: Answer = { status: 404, body: { code: "not_found" } };

/** An id as the API writes it. Only the one way of writing a number: no leading zero, no sign. */
export const idPattern = /^[1-9]\d{0,17}$/;

/** The id in a path like `/12`: what follows a collection in an address. Undefined for anything else. */
export const idInPath = (path: string) => (path.startsWith("/") && idPattern.test(path.slice(1)) ? path.slice(1) : undefined);

/** `idPattern` without its anchors, to build an address pattern from. */
export const idRule = idPattern.source.slice(1, -1);
