import { act, fireEvent } from "@testing-library/react";

/**
 * Ticks or clears a checkbox and waits until it has settled. Its library puts the box right in effects that run a moment after the form
 * is made and after each change: a click before that is undone. A browser runs them before the next click, a test does not (#240).
 */
export const tick = (input: HTMLElement) => act(async () => void fireEvent.click(input));
