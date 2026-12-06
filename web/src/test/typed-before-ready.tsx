import { act, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { PageReady } from "../components/page-ready.tsx";

let shown: { root?: Root; container: HTMLElement } | null = null;

/** Takes away the page of `typedBeforeReady`. In `afterEach` of a test file that uses it. */
export function clearTypedBeforeReady() {
  if (!shown) return;
  const { root, container } = shown;
  shown = null;
  if (root) act(() => root.unmount());
  container.remove();
}

/**
 * `ui` as the server sends it, with `typed` (value by field label) put into its fields before
 * React takes the page over, as on a slow phone. Replaces the page of an earlier call.
 */
export async function typedBeforeReady(ui: ReactNode, typed: Record<string, string>) {
  clearTypedBeforeReady();
  const page = (
    <>
      {ui}
      <PageReady />
    </>
  );
  const container = document.createElement("div");
  container.innerHTML = renderToString(page);
  document.body.append(container);
  // Recorded first, so a page whose filling fails is still taken away.
  const current: { root?: Root; container: HTMLElement } = { container };
  shown = current;
  for (const [label, value] of Object.entries(typed)) (within(container).getByLabelText(label) as HTMLInputElement).value = value;
  await act(async () => {
    current.root = hydrateRoot(container, page);
  });
}
