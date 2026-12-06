// jsdom has no ResizeObserver. An open tooltip (Chakra's, through floating-ui) watches its
// trigger with one while it places itself; this one watches nothing, as jsdom lays nothing out.
// A test that needs one that reports a change stubs its own (leaflet-map.test.tsx).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
