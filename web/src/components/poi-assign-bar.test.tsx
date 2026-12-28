import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { PoiAssignBar } from "./poi-assign-bar.tsx";
import { Provider } from "./provider.tsx";

// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("the bar tells how high it is, borders and padding included, each time that changes, and stops when it goes", () => {
  // jsdom has no ResizeObserver and lays nothing out: this one hands its callback to the test, which says how high the bar is.
  const observed: Element[] = [];
  let resized = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe(element: Element) {
        observed.push(element);
      }
      disconnect = disconnect;
    },
  );
  let height = 61;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-assign-bar") ? height : 0;
  });
  const onHeight = vi.fn();
  const { container, unmount } = render(
    <Provider>
      <PoiAssignBar tripId="7" poiIds={[]} hidden={0} stays={[]} stayName={() => ""} messages={en} onAssigned={() => {}} onCancel={() => {}} onHeight={onHeight} />
    </Provider>,
  );
  expect(observed).toEqual([container.querySelector("[data-assign-bar]")]);
  resized();
  height = 109;
  resized();
  expect(onHeight.mock.calls).toEqual([[61], [109]]);
  unmount();
  expect(disconnect).toHaveBeenCalledTimes(1);
});
